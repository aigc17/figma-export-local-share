/**
 * [INPUT]: 依赖 React HTML 属性、class-variance-authority 与 cn 样式合并
 * [OUTPUT]: 对外提供 Alert 与 AlertDescription 反馈原语，成功态使用无描边浅色表面，警告与危险态统一消费主题级语义令牌
 * [POS]: ui 原语层的全局反馈边界，统一成功、警告和错误通知的间距与色彩
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const alertVariants = cva("relative flex items-start gap-3 rounded-lg border px-4 py-3 text-sm", {
  variants: {
    variant: {
      success: "border-transparent bg-success-surface text-success-foreground",
      warning: "border-warning-border bg-warning-surface text-warning-foreground",
      destructive: "border-danger-border bg-danger-surface text-danger-foreground",
    },
  },
  defaultVariants: { variant: "success" },
});

export function Alert({ className, variant, ...props }: React.HTMLAttributes<HTMLDivElement> & VariantProps<typeof alertVariants>) {
  return <div role="alert" className={cn(alertVariants({ variant }), className)} {...props} />;
}

export function AlertDescription({ className, ...props }: React.HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn("min-w-0 leading-5", className)} {...props} />;
}
