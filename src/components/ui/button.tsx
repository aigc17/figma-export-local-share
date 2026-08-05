/**
 * [INPUT]: 依赖 React button 属性、class-variance-authority 变体与 cn 样式合并
 * [OUTPUT]: 对外提供以黑色主操作为核心的 Button 组件与跨主题交互变体
 * [POS]: ui 原语层的统一操作入口，业务层只选择语义变体与规格，不重复定义基础交互状态
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

export const buttonVariants = cva(
  "inline-flex cursor-pointer items-center justify-center gap-2 rounded-lg text-sm font-medium whitespace-nowrap transition-[background-color,color,border-color,box-shadow,transform] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-45 active:scale-[0.98]",
  {
    variants: {
      variant: {
        primary: "border border-primary bg-primary text-primary-foreground hover:border-primary-hover hover:bg-primary-hover",
        secondary: "border border-border bg-card text-card-foreground hover:border-input hover:bg-muted",
        ghost: "text-muted-foreground hover:bg-muted/85 hover:text-foreground",
        danger: "border border-danger-border bg-danger-surface text-danger-foreground hover:border-rose-400 hover:bg-rose-100 disabled:border-danger-border/70 disabled:bg-danger-surface disabled:text-danger-muted disabled:opacity-100 dark:hover:bg-rose-950",
      },
      size: {
        md: "h-10 px-4",
        sm: "h-8 px-3 text-xs",
        lg: "h-12 px-5",
        icon: "h-10 w-10",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export function Button({ className, variant, size, type = "button", ...props }: ButtonProps) {
  return <button type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
