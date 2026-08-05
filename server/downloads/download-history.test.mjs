/**
 * [INPUT]: 依赖 node:test、临时目录与 DownloadHistory 的持久化和磁盘识别能力
 * [OUTPUT]: 提供成功记录跨实例恢复与列表读取、既有副本自动识别、删除失效和耗时估算回归验证
 * [POS]: server 的下载历史契约测试，确保排除已下载功能不依赖单次浏览器会话
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DownloadHistory } from "./download-history.mjs";

const file = {
  key: "abc123",
  name: "首页",
  projectId: "project-1",
  projectName: "产品",
  teamId: "team-1",
};

test("download records survive process restarts and annotate inventory", (context) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "figma-history-"));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const historyPath = path.join(directory, ".local/history.json");
  const savedPath = path.join(directory, "copy.fig");
  fs.writeFileSync(savedPath, "figma");

  new DownloadHistory(historyPath).record(file, savedPath, 64_000);
  const restored = new DownloadHistory(historyPath);
  const projects = restored.annotate([{ id: "project-1", name: "产品", teamId: "team-1", files: [file] }], directory);

  assert.equal(projects[0].files[0].downloaded, true);
  assert.equal(projects[0].files[0].savedPath, savedPath);
  assert.equal(restored.getEstimateMs(), 64_000);
  assert.equal(restored.list().length, 1);
  assert.equal(restored.list()[0].projectName, "产品");
});

test("existing copies are recognized even before history exists", (context) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "figma-existing-"));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  // 旧版带 ID 目录仍可被识别
  const legacyDirectory = path.join(directory, "team-1", "产品 (project-1)");
  fs.mkdirSync(legacyDirectory, { recursive: true });
  fs.writeFileSync(path.join(legacyDirectory, "首页 (abc123).fig"), "figma");

  const projects = new DownloadHistory(path.join(directory, ".local/history.json"))
    .annotate([{ id: "project-1", name: "产品", teamId: "team-1", files: [file] }], directory);

  assert.equal(projects[0].files[0].downloaded, true);
});

test("clean-named copies are recognized via sidecar json", (context) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "figma-clean-"));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const projectDirectory = path.join(directory, "全部文件", "LX UED", "案例模版");
  fs.mkdirSync(projectDirectory, { recursive: true });
  const figPath = path.join(projectDirectory, "案例分享模版.fig");
  fs.writeFileSync(figPath, "figma");
  fs.writeFileSync(path.join(projectDirectory, "案例分享模版.json"), JSON.stringify({
    key: "abc123",
    fileName: "案例分享模版.fig",
    savedPath: figPath,
  }));

  const projects = new DownloadHistory(path.join(directory, ".local/history.json"))
    .annotate([{
      id: "project-1",
      name: "案例模版",
      teamId: "team-1",
      teamName: "LX UED",
      files: [{ ...file, name: "案例分享模版", teamName: "LX UED", projectName: "案例模版" }],
    }], directory);

  assert.equal(projects[0].files[0].downloaded, true);
  assert.equal(projects[0].files[0].savedPath, figPath);
});

test("deleted copies are not hidden by stale history", (context) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "figma-deleted-"));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const historyPath = path.join(directory, ".local/history.json");
  const savedPath = path.join(directory, "deleted.fig");
  fs.writeFileSync(savedPath, "figma");
  const history = new DownloadHistory(historyPath);
  history.record(file, savedPath, 70_000);
  fs.rmSync(savedPath);

  const projects = history.annotate([{ id: "project-1", name: "产品", teamId: "team-1", files: [file] }], directory);

  assert.equal(projects[0].files[0].downloaded, false);
  assert.deepEqual(history.list(), []);
});
