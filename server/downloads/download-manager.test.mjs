/**
 * [INPUT]: 依赖 node:test、断言库、临时目录、DownloadManager 的异步作业状态机与 download-io 的落盘/磁盘边界
 * [OUTPUT]: 提供 5–10 秒随机间隔边界、浏览器异常收口、认证页面获取失败/登录过期/Chrome 关闭暂停、磁盘预检、全队列暂停继续、单项暂停清除、清空队列与 persistPlaywrightDownload 落盘回归验证
 * [POS]: downloads 的状态机安全网，保证页面中断服务于控制语义且不产生未处理拒绝
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DownloadManager, randomDownloadIntervalMs } from "./download-manager.mjs";
import { checkDiskSpace, persistPlaywrightDownload } from "./download-io.mjs";

const sampleFile = (key) => ({ key, name: `文件 ${key}`, projectId: "project", projectName: "项目", teamId: "team", editorType: "figma" });

test("文件间隔每次可在 5 到 10 秒边界内重新抽样", () => {
  assert.equal(randomDownloadIntervalMs(() => 0), 5_000);
  assert.equal(randomDownloadIntervalMs(() => 0.5), 7_500);
  assert.equal(randomDownloadIntervalMs(() => 0.999999), 10_000);
});

async function waitFor(predicate, timeoutMs = 200) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  throw new Error("下载状态机测试超时");
}

function createBlockingPage() {
  let rejectNavigation = null;
  return {
    goto: () => new Promise((_resolve, reject) => { rejectNavigation = reject; }),
    close: async () => rejectNavigation?.(new Error("page closed by task control")),
  };
}

test("download failures settle the job without an unhandled rejection", async () => {
  const invisible = {
    isVisible: async () => false,
    count: async () => 0,
    first: () => invisible,
    click: async () => {},
    waitFor: async () => {},
    locator: () => invisible,
  };
  const page = {
    goto: async () => {},
    keyboard: { press: async () => {} },
    getByRole: () => ({ first: () => ({ click: async () => {} }), click: async () => {} }),
    getByText: () => invisible,
    waitForEvent: () => Promise.reject(new Error("browser closed")),
    waitForTimeout: async () => {},
    evaluate: async () => "",
    locator: () => ({
      first: () => ({
        waitFor: async () => {},
        isVisible: async () => true,
        click: async () => { throw new Error("menu unavailable"); },
        count: async () => 1,
        locator: () => invisible,
      }),
      click: async () => { throw new Error("menu unavailable"); },
      count: async () => 1,
    }),
    title: async () => "file",
    url: () => "https://www.figma.com/design/key",
    screenshot: async () => {},
  };
  const browserSession = {
    getAuthenticatedPage: async () => page,
    getStatus: () => ({ identity: { email: "user@example.com", handle: "User" } }),
  };
  const manager = new DownloadManager(browserSession, () => ({ downloadPath: "/tmp", waitTimeout: 0 }));

  manager.start([{ key: "key", name: "文件", projectId: "project", projectName: "项目", teamId: "team", editorType: "figma" }]);
  await new Promise((resolve) => setTimeout(resolve, 20));

  const snapshot = manager.getSnapshot();
  assert.equal(snapshot.status, "completed_with_errors");
  assert.equal(snapshot.items[0].status, "failed");
  assert.match(String(snapshot.items[0].error || ""), /menu unavailable|主菜单/);
});

test("pause and resume all restarts the active file without losing the queue", async () => {
  const browserSession = { getAuthenticatedPage: async () => createBlockingPage() };
  const manager = new DownloadManager(browserSession, () => ({ downloadPath: "/tmp", waitTimeout: 0 }));

  manager.start([sampleFile("one"), sampleFile("two")]);
  await waitFor(() => manager.getSnapshot()?.items[0].status === "downloading");
  await manager.pauseAll();
  assert.equal(manager.getSnapshot().status, "paused");
  assert.equal(manager.getSnapshot().items[0].status, "paused");

  manager.resumeAll();
  await waitFor(() => manager.getSnapshot()?.items[0].status === "downloading");
  assert.equal(manager.getSnapshot().status, "running");
  await manager.clearAll();
  assert.equal(manager.getSnapshot(), null);
});

test("individual pending tasks can be paused, resumed and removed", async () => {
  const browserSession = { getAuthenticatedPage: async () => createBlockingPage() };
  const manager = new DownloadManager(browserSession, () => ({ downloadPath: "/tmp", waitTimeout: 0 }));

  manager.start([sampleFile("active"), sampleFile("waiting")]);
  await waitFor(() => manager.getSnapshot()?.items[0].status === "downloading");
  await manager.pauseItem("waiting");
  assert.equal(manager.getSnapshot().items.find((item) => item.key === "waiting").status, "paused");
  manager.resumeItem("waiting");
  assert.equal(manager.getSnapshot().items.find((item) => item.key === "waiting").status, "pending");
  await manager.removeItem("waiting");
  assert.equal(manager.getSnapshot().items.some((item) => item.key === "waiting"), false);
  await manager.clearAll();
});

test("start while running enqueues additional files without dropping the active job", async () => {
  const browserSession = { getAuthenticatedPage: async () => createBlockingPage() };
  const manager = new DownloadManager(browserSession, () => ({ downloadPath: "/tmp", waitTimeout: 0 }));

  manager.start([sampleFile("active")]);
  await waitFor(() => manager.getSnapshot()?.items[0].status === "downloading");
  const snapshot = manager.start([sampleFile("extra"), sampleFile("active")]);
  assert.equal(snapshot.status, "running");
  assert.deepEqual(snapshot.items.map((item) => item.key), ["active", "extra"]);
  assert.equal(snapshot.items.find((item) => item.key === "extra").status, "pending");
  await manager.clearAll();
});

test("completed files can be enqueued again for re-download", async () => {
  const page = {
    goto: async () => { throw new Error("stop after open"); },
    close: async () => {},
  };
  const browserSession = { getAuthenticatedPage: async () => page, getStatus: () => ({ identity: null }) };
  const manager = new DownloadManager(browserSession, () => ({ downloadPath: "/tmp", waitTimeout: 0 }));

  manager.start([sampleFile("done")]);
  await waitFor(() => manager.getSnapshot()?.items[0].status === "failed");
  const snapshot = manager.start([sampleFile("done"), sampleFile("next")]);
  assert.equal(snapshot.status, "running");
  assert.equal(snapshot.items.find((item) => item.key === "done").status, "pending");
  assert.equal(snapshot.items.find((item) => item.key === "next").status, "pending");
  await manager.clearAll();
});

test("session expiry fails fast and pauses the queue instead of burning timeouts per file", async () => {
  const page = {
    goto: async () => {},
    url: () => "https://www.figma.com/login?cont=%2Fdesign%2Fkey",
    close: async () => {},
  };
  const browserSession = { getAuthenticatedPage: async () => page, getStatus: () => ({ identity: null }) };
  const manager = new DownloadManager(browserSession, () => ({ downloadPath: "/tmp", waitTimeout: 0 }));

  manager.start([sampleFile("expired"), sampleFile("queued")]);
  await waitFor(() => manager.getSnapshot()?.status === "paused");

  const snapshot = manager.getSnapshot();
  assert.equal(snapshot.items.find((item) => item.key === "expired").status, "failed");
  assert.match(String(snapshot.items.find((item) => item.key === "expired").error || ""), /登录已过期|已登出/);
  // 剩余文件保持 pending，等用户重新连接后恢复，而不是逐个烧 10 分钟超时。
  assert.equal(snapshot.items.find((item) => item.key === "queued").status, "pending");
  await manager.clearAll();
});

test("failure before acquiring an authenticated page pauses instead of failing the remaining queue", async () => {
  const browserSession = {
    getAuthenticatedPage: async () => { throw new Error("请先重新连接网页登录"); },
  };
  const manager = new DownloadManager(browserSession, () => ({ downloadPath: "/tmp", waitTimeout: 0 }));

  manager.start([sampleFile("blocked"), sampleFile("waiting")]);
  await waitFor(() => manager.getSnapshot()?.status === "paused");

  const snapshot = manager.getSnapshot();
  assert.equal(snapshot.items.find((item) => item.key === "blocked").status, "failed");
  assert.match(String(snapshot.items.find((item) => item.key === "blocked").error || ""), /队列已暂停/);
  assert.equal(snapshot.items.find((item) => item.key === "waiting").status, "pending");
  await manager.clearAll();
});

test("a manually closed Chrome pauses the queue with an actionable error", async () => {
  const page = {
    goto: async () => { throw new Error("Target page, context or browser has been closed"); },
    close: async () => {},
  };
  const browserSession = { getAuthenticatedPage: async () => page, getStatus: () => ({ identity: null }) };
  const manager = new DownloadManager(browserSession, () => ({ downloadPath: "/tmp", waitTimeout: 0 }));

  manager.start([sampleFile("interrupted"), sampleFile("waiting")]);
  await waitFor(() => manager.getSnapshot()?.status === "paused");

  const snapshot = manager.getSnapshot();
  assert.equal(snapshot.items.find((item) => item.key === "interrupted").status, "failed");
  assert.match(String(snapshot.items.find((item) => item.key === "interrupted").error || ""), /专用 Chrome 窗口已关闭/);
  assert.equal(snapshot.items.find((item) => item.key === "waiting").status, "pending");
  await manager.clearAll();
});

test("checkDiskSpace reports real free bytes and only blocks with explicit evidence", () => {
  const healthy = checkDiskSpace(os.tmpdir());
  assert.equal(healthy.ok, true);
  assert.ok(healthy.freeBytes > 0);
  // 阈值拉到无穷大：同一磁盘必然不足，验证拦截路径。
  const blocked = checkDiskSpace(os.tmpdir(), Number.MAX_SAFE_INTEGER);
  assert.equal(blocked.ok, false);
  // 目录不存在 / statfs 不可用：拿不到证据不拦截，交给下载链路兜底。
  assert.equal(checkDiskSpace(path.join(os.tmpdir(), "figma-export-missing-dir", "nested")).ok, true);
});

test("persistPlaywrightDownload waits for temp file and copies into nested folders", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "figma-export-persist-"));
  const tempFile = path.join(root, "playwright-temp-download");
  const savedPath = path.join(root, "全部文件", "教育", "-大屏素材", "1227买吖-新品牌.fig");
  fs.writeFileSync(tempFile, "fig-binary");

  const download = {
    failure: async () => null,
    path: async () => tempFile,
    saveAs: async (target) => {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(tempFile, target);
    },
  };

  await persistPlaywrightDownload(download, savedPath);
  assert.equal(fs.readFileSync(savedPath, "utf8"), "fig-binary");
  fs.rmSync(root, { recursive: true, force: true });
});

test("persistPlaywrightDownload falls back to copyFile when saveAs hits ENOENT", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "figma-export-persist-fallback-"));
  const tempFile = path.join(root, "playwright-temp-download");
  const savedPath = path.join(root, "nested", "file.fig");
  fs.writeFileSync(tempFile, "recovered");

  const download = {
    failure: async () => null,
    path: async () => tempFile,
    saveAs: async () => {
      throw new Error("download.saveAs: ENOENT: no such file or directory, copyfile");
    },
  };

  await persistPlaywrightDownload(download, savedPath);
  assert.equal(fs.readFileSync(savedPath, "utf8"), "recovered");
  fs.rmSync(root, { recursive: true, force: true });
});

test("persistPlaywrightDownload explains missing temp artifacts in Chinese", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "figma-export-persist-missing-"));
  const savedPath = path.join(root, "missing.fig");
  const download = {
    failure: async () => null,
    path: async () => path.join(root, "gone"),
    saveAs: async () => {
      throw new Error("download.saveAs: ENOENT: no such file or directory, copyfile '/tmp/gone' -> '/tmp/missing.fig'");
    },
  };

  await assert.rejects(
    () => persistPlaywrightDownload(download, savedPath),
    /临时下载文件已丢失|未留下可写入的临时文件/,
  );
  fs.rmSync(root, { recursive: true, force: true });
});
