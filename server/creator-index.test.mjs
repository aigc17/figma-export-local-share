/**
 * [INPUT]: 依赖 node:test、临时目录与 CreatorIndex 的后台增量缓存能力
 * [OUTPUT]: 提供创建者识别、运行中清单更新补跑、个人草稿直通、共享来源排除、当前用户筛选、清除中断与跨实例缓存复用回归验证
 * [POS]: server 的创建者索引契约测试，确保“我创建的”完整来源可恢复且不会重复请求已知团队文件
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CreatorIndex } from "./creator-index.mjs";

const projects = [{
  id: "project-1",
  files: [{ key: "mine" }, { key: "shared" }],
}];

async function waitForDone(index) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const snapshot = index.getSnapshot();
    if (snapshot.status !== "running") return snapshot;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  throw new Error("创建者索引测试超时");
}

test("creator index identifies own files and reuses persisted metadata", async (context) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "figma-creators-"));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const cachePath = path.join(directory, "creator-index.json");
  const requested = [];
  const loadCreator = async (key) => {
    requested.push(key);
    return { id: key === "mine" ? "user-1" : "user-2", handle: key };
  };

  const index = new CreatorIndex(cachePath, loadCreator, 0);
  index.start(projects, "token", "user-1");
  const snapshot = await waitForDone(index);
  assert.deepEqual(snapshot.ownFileKeys, ["mine"]);
  assert.equal(snapshot.completedFiles, 2);

  const restored = new CreatorIndex(cachePath, async () => {
    throw new Error("不应重复请求缓存文件");
  }, 0);
  const restoredSnapshot = restored.start(projects, "token", "user-1");
  assert.equal(restoredSnapshot.status, "done");
  assert.deepEqual(restoredSnapshot.ownFileKeys, ["mine"]);
  assert.deepEqual(requested, ["mine", "shared"]);
});

test("creator index reruns with the latest inventory when files arrive during an active batch", async (context) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "figma-creators-refresh-"));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const requested = [];
  let releaseFirst;
  let markFirstStarted;
  const firstStarted = new Promise((resolve) => { markFirstStarted = resolve; });
  const index = new CreatorIndex(path.join(directory, "creator-index.json"), async (key) => {
    requested.push(key);
    if (key === "old-file") {
      markFirstStarted();
      await new Promise((resolve) => { releaseFirst = resolve; });
    }
    return { id: "user-1", handle: key };
  }, 0);

  index.start([{ id: "project", files: [{ key: "old-file" }] }], "token", "user-1");
  await firstStarted;
  index.start([{ id: "project", files: [{ key: "old-file" }, { key: "new-file" }] }], "token", "user-1");
  releaseFirst();

  const snapshot = await waitForDone(index);
  assert.equal(snapshot.totalFiles, 2);
  assert.equal(snapshot.completedFiles, 2);
  assert.deepEqual(snapshot.ownFileKeys.sort(), ["new-file", "old-file"]);
  assert.deepEqual(requested, ["old-file", "new-file"]);
});

test("creator index includes drafts without requesting metadata", async (context) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "figma-drafts-"));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const requested = [];
  const index = new CreatorIndex(path.join(directory, "creator-index.json"), async (key) => {
    requested.push(key);
    return { id: "other-user", handle: "other" };
  }, 0);

  index.start([{ id: "drafts", files: [{ key: "draft-file", source: "drafts" }, { key: "team-file" }] }], "token", "user-1");
  const snapshot = await waitForDone(index);
  assert.deepEqual(snapshot.ownFileKeys, ["draft-file"]);
  assert.deepEqual(requested, ["team-file"]);
});

test("creator index excludes shared source without requesting metadata", async (context) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "figma-shared-"));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const requested = [];
  const index = new CreatorIndex(path.join(directory, "creator-index.json"), async (key) => {
    requested.push(key);
    return { id: "user-1", handle: "me" };
  }, 0);

  index.start([{ id: "shared", files: [{ key: "shared-file", source: "shared" }, { key: "team-file" }] }], "token", "user-1");
  const snapshot = await waitForDone(index);
  assert.deepEqual(snapshot.ownFileKeys, ["team-file"]);
  assert.deepEqual(requested, ["team-file"]);
});

test("clearing creator index prevents an in-flight lookup from restoring sensitive cache", async (context) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "figma-clear-creators-"));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const cachePath = path.join(directory, "creator-index.json");
  let releaseLookup;
  let markStarted;
  const started = new Promise((resolve) => { markStarted = resolve; });
  const index = new CreatorIndex(cachePath, async () => {
    markStarted();
    return new Promise((resolve) => { releaseLookup = resolve; });
  }, 0);

  index.start([{ id: "project", files: [{ key: "in-flight" }] }], "token", "user-1");
  await started;
  index.clear();
  releaseLookup({ id: "user-1", handle: "User" });
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(index.getSnapshot().status, "idle");
  assert.equal(fs.existsSync(cachePath), false);
});
