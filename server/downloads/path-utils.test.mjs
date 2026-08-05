/**
 * [INPUT]: 依赖 Node test/assert 与 path-utils 的路径、URL 纯函数
 * [OUTPUT]: 对外提供可由 node --test 执行的路径边界、干净命名、重名序号与产品路由回归用例
 * [POS]: server 的快速安全网，锁定跨平台文件名、来源镜像与多编辑器路由行为
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  allocateUniqueBaseName,
  buildFileUrl,
  buildProjectDirectory,
  buildProjectDirectoryCandidates,
  isPathInside,
  sanitizeSegment,
} from "./path-utils.mjs";

test("sanitizeSegment removes path separators and reserved characters", () => {
  assert.equal(sanitizeSegment('A/B: C*? "D"'), "A-B- C-- -D-");
});

test("sanitizeSegment truncates by UTF-8 bytes so CJK names stay under NAME_MAX", () => {
  // 140 个中文字符 = 420 字节，按字符截断会触发 ENAMETOOLONG（NAME_MAX = 255 字节）。
  const cjk = sanitizeSegment("汉".repeat(200));
  assert.ok(Buffer.byteLength(cjk, "utf8") <= 180);
  assert.ok(cjk.length > 0);
  // ASCII 名称维持原有 140 字符上限，不受字节截断影响。
  assert.equal(sanitizeSegment("a".repeat(200)).length, 140);
  // 截断不撕裂多字节字符。
  const mixed = sanitizeSegment(`${"x".repeat(178)}汉汉`);
  assert.ok(Buffer.byteLength(mixed, "utf8") <= 180);
  assert.ok(!mixed.includes("\uFFFD"));
});

test("isPathInside rejects the root, traversal and sibling prefixes", () => {
  assert.equal(isPathInside("/downloads", "/downloads/全部文件/example.fig"), true);
  assert.equal(isPathInside("/downloads", "/downloads"), false);
  assert.equal(isPathInside("/downloads", "/downloads-archive/example.fig"), false);
  assert.equal(isPathInside("/downloads", "/private/example.fig"), false);
});

test("buildFileUrl maps supported editor types", () => {
  assert.equal(buildFileUrl({ key: "abc", editorType: "figma" }), "https://www.figma.com/design/abc/");
  assert.equal(buildFileUrl({ key: "abc", editorType: "figjam" }), "https://www.figma.com/board/abc/");
  assert.equal(buildFileUrl({ key: "abc", editorType: "slides" }), "https://www.figma.com/slides/abc/");
  assert.equal(buildFileUrl({ key: "abc", editorType: "buzz" }), "https://www.figma.com/buzz/abc/");
});

test("buildProjectDirectory keeps drafts under the personal-space mirror", () => {
  const file = { source: "drafts", migrationCategory: "created-by-me" };
  assert.equal(buildProjectDirectory("/downloads", file), "/downloads/我创建的/个人空间/草稿");
});

test("buildProjectDirectory keeps direct shares in an isolated source folder", () => {
  const file = { source: "shared", migrationCategory: "shared-with-me" };
  assert.equal(buildProjectDirectory("/downloads", file), "/downloads/与我共享/直接共享");
});

test("buildProjectDirectory uses clean team and project names without ids", () => {
  const file = {
    teamId: "team/1",
    teamName: "Core Team",
    projectId: "project:2",
    projectName: "Design System",
    migrationCategory: "created-by-me",
  };
  assert.equal(buildProjectDirectory("/downloads", file), "/downloads/我创建的/Core Team/Design System");
});

test("buildProjectDirectoryCandidates keeps legacy id folders discoverable", () => {
  const file = { teamId: "team-1", teamName: "Core Team", projectId: "project-2", projectName: "Design System" };
  assert.deepEqual(buildProjectDirectoryCandidates("/downloads", file), [
    "/downloads/全部文件/Core Team/Design System",
    "/downloads/我创建的/Core Team/Design System",
    "/downloads/全部文件/Core Team (team-1)/Design System (project-2)",
    "/downloads/我创建的/Core Team (team-1)/Design System (project-2)",
    "/downloads/全部文件/team-1/Design System (project-2)",
    "/downloads/我创建的/team-1/Design System (project-2)",
    "/downloads/team-1/Design System (project-2)",
  ]);
});

test("allocateUniqueBaseName keeps original name until collision", () => {
  const taken = new Set();
  const exists = (name) => taken.has(name);
  assert.equal(allocateUniqueBaseName("案例分享模版", ".fig", exists), "案例分享模版");
  taken.add("案例分享模版.fig");
  assert.equal(allocateUniqueBaseName("案例分享模版", ".fig", exists), "案例分享模版 1");
  taken.add("案例分享模版 1.fig");
  taken.add("案例分享模版 1.json");
  assert.equal(allocateUniqueBaseName("案例分享模版", ".fig", exists), "案例分享模版 2");
});
