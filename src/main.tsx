/**
 * [INPUT]: 依赖 React 19 root 挂载、App 编排组件、ThemeProvider 与全局 TailwindCSS 样式
 * [OUTPUT]: 对外提供浏览器端 Figma Export Local 应用实例
 * [POS]: src 的唯一运行时入口，不承载业务状态
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { ThemeProvider } from "@/components/ThemeProvider";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider><App /></ThemeProvider>
  </StrictMode>,
);
