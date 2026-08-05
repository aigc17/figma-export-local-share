/**
 * [INPUT]: 接收 0—100 作业完成比例与 cn 样式合并
 * [OUTPUT]: 对外提供采用 Figma 纯蓝色的 Progress 进度原语
 * [POS]: ui 原语层的作业可观测边界，以单一蓝色进度语言承载加载、同步与下载计数
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import { cn } from "@/lib/utils";

export function Progress({ value, className }: { value: number; className?: string }) {
  return (
    <div className={cn("h-2 overflow-hidden rounded-full bg-muted", className)} role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full rounded-full bg-progress transition-[width] duration-500" style={{ width: `${Math.min(Math.max(value, 0), 100)}%` }} />
    </div>
  );
}
