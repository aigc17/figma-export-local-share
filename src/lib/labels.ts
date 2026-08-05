/**
 * [INPUT]: 依赖 types.ts 的领域状态枚举与浏览器 Intl 格式化能力
 * [OUTPUT]: 对外提供认证/作业/条目状态文案映射、formatDuration（预估）与 formatElapsed（实测整秒总耗时）、徽标语义
 * [POS]: lib 的展示语义层，让接入页与本地下载工作台共享同一套中文状态语言
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import type { AuthStatus, DownloadJob } from "./types";

export function authBadge(status: AuthStatus["status"]) {
  if (status === "connected") return "success" as const;
  if (status === "connecting") return "warning" as const;
  if (status === "error") return "danger" as const;
  return "neutral" as const;
}

export const authStatusLabels: Record<AuthStatus["status"], string> = {
  disconnected: "未连接",
  connecting: "连接中",
  connected: "已连接",
  error: "连接异常",
};

export const jobStatusLabels: Record<DownloadJob["status"], string> = {
  running: "下载中",
  paused: "已暂停",
  stopped: "已停止",
  completed: "已完成",
  completed_with_errors: "部分失败",
  failed: "失败",
};

export const itemStatusLabels: Record<string, string> = {
  pending: "等待中",
  downloading: "下载中",
  paused: "已暂停",
  completed: "已完成",
  failed: "失败",
  stopped: "已停止",
};

export const phaseLabels: Record<string, string> = {
  queued: "已进入队列",
  opening: "正在打开文件",
  loading: "正在加载 Figma",
  menu: "正在触发本地副本",
  preparing: "Figma 正在打包本地副本",
  transferring: "正在接收文件流",
  saving: "正在写入磁盘",
  paused: "已暂停，继续后将重新生成该文件",
  completed: "下载完成",
  failed: "下载失败",
  stopped: "已停止",
};

export function formatDate(value: string) {
  if (!value) return "未知时间";
  return new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

export function formatDuration(milliseconds: number) {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
  if (seconds < 60) return `约 ${seconds} 秒`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  return `约 ${minutes} 分${remainingSeconds ? ` ${remainingSeconds} 秒` : ""}`;
}

/** 实测耗时（总耗时/单文件耗时），整秒显示，不用“约”。 */
export function formatElapsed(milliseconds: number) {
  // 必须先 /1000 再 floor，否则 floor(ms)/1000 会留下 70.063999… 这类浮点尾巴。
  const totalSeconds = Math.max(0, Math.floor((Number(milliseconds) || 0) / 1000));
  if (totalSeconds < 60) return `${totalSeconds} 秒`;
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours} 时 ${String(minutes).padStart(2, "0")} 分 ${String(seconds).padStart(2, "0")} 秒`;
  }
  return `${minutes} 分 ${String(seconds).padStart(2, "0")} 秒`;
}
