/**
 * [INPUT]: 依赖 React label 属性与 cn 样式合并
 * [OUTPUT]: 对外提供遵循自然字形与中等字重的 Label 表单语义原语
 * [POS]: ui 原语层的表单说明边界，确保配置项可识别且可聚焦
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import * as React from "react";
import { cn } from "@/lib/utils";

export function Label({ className, ...props }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn("text-xs font-medium text-muted-foreground", className)} {...props} />;
}
