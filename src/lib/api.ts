/**
 * [INPUT]: 依赖 browser fetch 与 types.ts 的本地 API 契约
 * [OUTPUT]: 对外提供 api 对象，封装身份门禁、Chrome replace 换号、Cookie 登录、本机数据清除、清单与本地下载请求
 * [POS]: lib 的 HTTP 防腐层，将服务可用性、错误解析、响应校验与请求细节从 App 编排层移出
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import type { AccessStatus, AppConfig, AuthStatus, CreatorIndexProgress, DownloadHistoryEntry, DownloadJob, FigmaFile, FigmaIdentity, FigmaTeam, InventoryLoadOptions, InventoryProgress, InventoryResult, InventoryWarning, WorkspaceCatalog } from "./types";

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { "Content-Type": "application/json" },
      ...options,
    });
  } catch {
    throw new Error("无法连接本地服务，请确认 Figma Export Local 仍在运行");
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `请求失败 (${response.status})`);
  return body as T;
}

async function requestArray<T>(url: string, options?: RequestInit): Promise<T[]> {
  const body = await request<unknown>(url, options);
  if (!Array.isArray(body)) throw new Error(`接口 ${url} 返回了无效数据，请重启本地服务后重试`);
  return body as T[];
}

export const api = {
  getAccessStatus: () => request<AccessStatus>("/api/access/status"),
  clearLocalData: () => request<{ ok: boolean; config: AppConfig; auth: AuthStatus }>("/api/local-data", { method: "DELETE" }),
  getConfig: () => request<AppConfig>("/api/config"),
  saveConfig: (config: Partial<AppConfig> & { accessToken?: string; authCookie?: string }) =>
    request<AppConfig>("/api/config", { method: "PUT", body: JSON.stringify(config) }),
  openDownloadDirectory: () => request<{ ok: boolean; path: string }>("/api/config/open-download", { method: "POST" }),
  revealDownloadedFile: (savedPath: string) => request<{ ok: boolean; path: string }>("/api/config/reveal-file", { method: "POST", body: JSON.stringify({ path: savedPath }) }),
  openLogin: (options: { replace?: boolean } = {}) =>
    request<AuthStatus>("/api/auth/login", { method: "POST", body: JSON.stringify(options) }),
  loginWithCookie: (authCookie: string, preferredUserId = "") =>
    request<AuthStatus>("/api/auth/cookie", {
      method: "POST",
      body: JSON.stringify({ authCookie, preferredUserId: preferredUserId || undefined }),
    }),
  getAuthStatus: () => request<AuthStatus>("/api/auth/status"),
  verifyAccessToken: (allowCacheReset = false) => request<FigmaIdentity>("/api/auth/token/verify", { method: "POST", body: JSON.stringify({ allowCacheReset }) }),
  getCachedTeams: () => requestArray<FigmaTeam>("/api/auth/teams"),
  discoverTeams: () => requestArray<FigmaTeam>("/api/auth/teams", { method: "POST" }),
  getCachedWorkspaces: () => request<WorkspaceCatalog>("/api/auth/workspaces"),
  discoverWorkspaces: () => request<WorkspaceCatalog>("/api/auth/workspaces", { method: "POST" }),
  getCachedInventory: () => request<InventoryResult>("/api/inventory"),
  /** 只抓指定团队/个人源；不传则后端回退 config.teamIds（兼容旧路径） */
  loadInventory: (options: InventoryLoadOptions = {}) =>
    request<InventoryResult>("/api/inventory", { method: "POST", body: JSON.stringify(options) }),
  /** 仅重试未完整读取的来源；传 warnings 子集=单项/多项，省略=缓存内全部告警 */
  retryInventoryWarnings: (warnings?: InventoryWarning[]) =>
    request<InventoryResult>("/api/inventory/retry-warnings", {
      method: "POST",
      body: JSON.stringify(warnings ? { warnings } : {}),
    }),
  getInventoryProgress: () => request<InventoryProgress>("/api/inventory/progress"),
  getCreatorIndex: () => request<CreatorIndexProgress>("/api/inventory/creators"),
  getJob: () => request<DownloadJob | null>("/api/downloads"),
  getDownloadHistory: () => requestArray<DownloadHistoryEntry>("/api/downloads/history"),
  startDownload: (files: FigmaFile[]) =>
    request<DownloadJob>("/api/downloads", { method: "POST", body: JSON.stringify({ files }) }),
  enqueueDownload: (files: FigmaFile[]) =>
    request<DownloadJob>("/api/downloads/enqueue", { method: "POST", body: JSON.stringify({ files }) }),
  stopDownload: () => request<DownloadJob>("/api/downloads/stop", { method: "POST" }),
  pauseAllDownloads: () => request<DownloadJob | null>("/api/downloads/pause", { method: "POST" }),
  resumeAllDownloads: () => request<DownloadJob | null>("/api/downloads/resume", { method: "POST" }),
  clearAllDownloads: () => request<null>("/api/downloads", { method: "DELETE" }),
  pauseDownloadItem: (key: string) => request<DownloadJob | null>(`/api/downloads/items/${encodeURIComponent(key)}/pause`, { method: "POST" }),
  resumeDownloadItem: (key: string) => request<DownloadJob | null>(`/api/downloads/items/${encodeURIComponent(key)}/resume`, { method: "POST" }),
  clearDownloadItem: (key: string) => request<DownloadJob | null>(`/api/downloads/items/${encodeURIComponent(key)}`, { method: "DELETE" }),
  retryDownload: () => request<DownloadJob>("/api/downloads/retry", { method: "POST" }),
};
