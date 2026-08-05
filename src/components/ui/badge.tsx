/**
 * [INPUT]: 依赖 React HTML 属性、class-variance-authority 变体与 cn 样式合并
 * [OUTPUT]: 对外提供 Badge 状态原语，成功态使用无描边浅绿表面与深绿前景，警告/危险态消费对应主题令牌
 * [POS]: ui 原语层的微型状态表达，区分连接、执行、成功和错误语义
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva("inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-medium", {
  variants: {
    variant: {
      neutral: "border-border bg-muted text-muted-foreground",
      // 成功态用浅绿表面（#F3FFE3），不用高饱和强调绿，避免账号徽标过抢眼
      success: "border-transparent bg-success-surface text-success-foreground",
      warning: "border-warning-border bg-warning-surface text-warning-foreground",
      danger: "border-danger-border bg-danger-surface text-danger-foreground",
    },
  },
  defaultVariants: { variant: "neutral" },
});

export function Badge({ className, variant, ...props }: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
