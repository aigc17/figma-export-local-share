/**
 * [INPUT]: 依赖 Node child_process、项目 server/index.mjs 与本地 Vite 入口
 * [OUTPUT]: 对外提供统一开发启动器，同时拉起 API 服务与 Vite，并把 CLI 参数（--port/--host 等）原样转发给 Vite
 * [POS]: scripts 的本地开发编排，替代 concurrently 以支持预览平台向 npm run dev 注入端口参数
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const viteBin = path.join(root, "node_modules", "vite", "bin", "vite.js");
const viteArgs = process.argv.slice(2);

const children = [
  spawn(process.execPath, ["--watch", "server/index.mjs"], { cwd: root, stdio: "inherit" }),
  spawn(process.execPath, [viteBin, ...viteArgs], { cwd: root, stdio: "inherit" }),
];

let shuttingDown = false;

function stopAll(exitCode) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (!child.killed) child.kill("SIGTERM");
  }
  setTimeout(() => process.exit(exitCode), 300).unref();
}

process.on("SIGINT", () => stopAll(130));
process.on("SIGTERM", () => stopAll(143));

for (const child of children) {
  child.on("exit", (code, signal) => {
    if (!shuttingDown) {
      stopAll(signal ? 0 : (code ?? 0));
    }
  });
}
