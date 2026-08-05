/**
 * [INPUT]: 依赖 Vite React 与 TailwindCSS v4 ESM 插件，依赖 Node path 解析工作区别名
 * [OUTPUT]: 对外提供前端构建、@ 别名、稳定的 127.0.0.1 开发监听与本地 API 代理配置
 * [POS]: 项目根部的 ESM 前端构建边界，将 React 开发服务器经本机 IPv4 与 4310 端口后端协作
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const rootDirectory = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(rootDirectory, "src"),
    },
  },
  server: {
    host: "127.0.0.1",
    port: 4311,
    proxy: {
      "/api": "http://127.0.0.1:4310",
    },
  },
});
