/**
 * [INPUT]: 依赖 Radix Tabs 的可访问状态机与 cn 样式合并
 * [OUTPUT]: 对外提供 Figma 式中性分段 Tabs 原语，统一悬浮、按下、焦点、选中与禁用状态
 * [POS]: ui 原语层的分组导航边界，保证页面、来源与下载状态切换具有一致尺寸和交互反馈
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import * as React from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import { cn } from "@/lib/utils";

export const Tabs = TabsPrimitive.Root;

export function TabsList({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.List>) {
  return <TabsPrimitive.List className={cn("inline-flex items-center rounded-lg bg-muted p-1 text-muted-foreground", className)} {...props} />;
}

export function TabsTrigger({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return <TabsPrimitive.Trigger className={cn("inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-md px-3 text-xs font-medium whitespace-nowrap outline-none transition-[background-color,color,transform] duration-150 hover:bg-card/80 hover:text-foreground active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-offset-1 focus-visible:ring-offset-background disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-40 data-[state=active]:bg-card data-[state=active]:text-foreground", className)} {...props} />;
}

export function TabsContent({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return <TabsPrimitive.Content className={cn("outline-none focus-visible:ring-2 focus-visible:ring-ring/70", className)} {...props} />;
}
