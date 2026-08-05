/**
 * [INPUT]: 依赖 node:test、临时目录与 InventoryCache
 * [OUTPUT]: 验证缓存跨进程恢复、按团队增量替换、渐进写入时间语义与失败项目快照保留
 * [POS]: server 的清单缓存回归测试，守住部分同步不能破坏完整事实的边界
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { InventoryCache } from "./inventory-cache.mjs";

test("inventory cache restores teams and replaces only refreshed teams", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "figma-export-local-cache-"));
  const cachePath = path.join(directory, "inventory.json");
  const cache = new InventoryCache(cachePath);
  cache.saveTeams([{ id: "1", name: "One" }]);
  cache.mergeInventory({ projects: [{ id: "old-1", teamId: "1" }, { id: "old-2", teamId: "2" }], warnings: [] });
  cache.mergeInventory({ projects: [{ id: "new-1", teamId: "1" }], warnings: [] }, ["1"]);

  const restored = new InventoryCache(cachePath).getSnapshot();
  assert.deepEqual(restored.teams, [{ id: "1", name: "One" }]);
  assert.deepEqual(restored.projects.map((project) => project.id), ["old-2", "new-1"]);
  assert.ok(restored.refreshedAt);
});

test("inventory cache preserves projects that fail during a partial refresh", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "figma-export-local-partial-"));
  const cache = new InventoryCache(path.join(directory, "inventory.json"));
  cache.mergeInventory({ projects: [{ id: "kept", teamId: "1" }, { id: "changed", teamId: "1" }], warnings: [] });
  cache.mergeInventory({
    projects: [{ id: "changed", teamId: "1", version: 2 }],
    warnings: [{ teamId: "1", projectId: "kept", status: 429, message: "Rate limit exceeded" }],
  }, ["1"]);

  assert.deepEqual(cache.getSnapshot().projects, [
    { id: "kept", teamId: "1" },
    { id: "changed", teamId: "1", version: 2 },
  ]);
});

test("progressive inventory writes do not mark the full refresh complete", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "figma-export-local-progressive-"));
  const cache = new InventoryCache(path.join(directory, "inventory.json"));

  cache.mergeInventory({ projects: [{ id: "partial", teamId: "1" }], warnings: [] }, ["1"], "owner", { markRefreshed: false });
  assert.equal(cache.getSnapshot().refreshedAt, null);
  assert.deepEqual(cache.getSnapshot().refreshedAtBySource, {});

  cache.mergeInventory({ projects: [{ id: "complete", teamId: "1" }], warnings: [] }, ["1"], "owner");
  assert.ok(cache.getSnapshot().refreshedAt);
  assert.ok(cache.getSnapshot().refreshedAtBySource["1"]);
});

test("scoped refresh stamps only touched sources and keeps other space warnings", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "figma-export-local-scoped-"));
  const cache = new InventoryCache(path.join(directory, "inventory.json"));
  cache.mergeInventory({
    projects: [{ id: "a", teamId: "team-a" }, { id: "b", teamId: "team-b" }],
    warnings: [{ teamId: "team-b", projectId: "", projectName: "B", status: 403, message: "无权限" }],
  }, ["team-a", "team-b"], "owner");
  const beforeA = cache.getSnapshot().refreshedAtBySource["team-a"];
  const beforeB = cache.getSnapshot().refreshedAtBySource["team-b"];

  // ISO 时间戳精度到毫秒：稍等再写，避免同毫秒误判“未更新”。
  await new Promise((resolve) => setTimeout(resolve, 5));
  cache.mergeInventory({
    projects: [{ id: "a2", teamId: "team-a" }],
    warnings: [{ teamId: "team-a", projectId: "x", projectName: "X", status: 429, message: "限流" }],
  }, ["team-a"], "owner");

  const snap = cache.getSnapshot();
  assert.deepEqual(snap.projects.map((project) => project.id).sort(), ["a2", "b"]);
  assert.equal(snap.warnings.some((warning) => warning.teamId === "team-b"), true);
  assert.equal(snap.warnings.some((warning) => warning.teamId === "team-a"), true);
  assert.notEqual(snap.refreshedAtBySource["team-a"], beforeA);
  assert.equal(snap.refreshedAtBySource["team-b"], beforeB);
});

test("mergeRetry replaces only targeted projects and keeps full refresh timestamp", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "figma-export-local-retry-"));
  const cache = new InventoryCache(path.join(directory, "inventory.json"));
  cache.mergeInventory({
    projects: [
      { id: "kept", teamId: "1" },
      { id: "failed", teamId: "1" },
      { id: "other-team", teamId: "2" },
    ],
    warnings: [
      { teamId: "1", projectId: "failed", projectName: "失败项目", status: 429, message: "限流" },
      { teamId: "2", projectId: "", projectName: "团队 2", status: 403, message: "无权限" },
    ],
  }, ["1", "2"], "owner");
  const before = cache.getSnapshot().refreshedAt;

  const next = cache.mergeRetry(
    { projects: [{ id: "failed", teamId: "1", files: [{ key: "a" }] }] },
    {
      ownerId: "owner",
      replaceProjectIds: ["failed"],
      warnings: [{ teamId: "2", projectId: "", projectName: "团队 2", status: 403, message: "无权限" }],
    },
  );

  assert.equal(next.refreshedAt, before);
  assert.deepEqual(next.projects.map((project) => project.id).sort(), ["failed", "kept", "other-team"]);
  assert.deepEqual(next.projects.find((project) => project.id === "failed")?.files, [{ key: "a" }]);
  assert.equal(next.warnings.length, 1);
  assert.equal(next.warnings[0].teamId, "2");
});
