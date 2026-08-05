/**
 * [INPUT]: 依赖 clsx 条件类名与 tailwind-merge 冲突消解能力
 * [OUTPUT]: 对外提供 cn 函数，合并可选 TailwindCSS 类名
 * [POS]: lib 的样式基础工具，被所有 shadcn 原语消费
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
