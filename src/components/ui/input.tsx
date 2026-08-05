/**
 * [INPUT]: 依赖 React input 属性与 cn 样式合并
 * [OUTPUT]: 对外提供 8px 圆角、黑色聚焦反馈的 Input 表单原语
 * [POS]: ui 原语层的文本输入边界，统一密钥、ID 和路径配置的交互状态
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import * as React from "react";
import { cn } from "@/lib/utils";

export function Input({ className, ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn("h-10 w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground outline-none transition placeholder:text-subtle hover:border-muted-foreground focus:border-ring focus:ring-2 focus:ring-ring/15 disabled:cursor-not-allowed disabled:opacity-50", className)} {...props} />;
}
