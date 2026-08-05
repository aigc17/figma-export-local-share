/**
 * [INPUT]: 依赖本地 API 的 JSON 契约与 Figma 团队、个人草稿、直接共享三来源领域语义
 * [OUTPUT]: 对外提供单账号配置、Token—网页登录身份、三来源清单分阶段状态、访问警告、创建者索引、下载历史与作业类型
 * [POS]: lib 的跨界契约层，约束 React 状态与 Express 返回值保持同构
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
export interface AppConfig {
  teamId: string;
  teamIds: string[];
  downloadPath: string;
  waitTimeout: number;
  tokenConfigured: boolean;
  authCookieConfigured: boolean;
  setupCompletedAt: string | null;
}

export interface AuthStatus {
  status: "disconnected" | "connecting" | "connected" | "error";
  message: string;
  method?: "chrome" | "cookie" | null;
  identity?: FigmaIdentity | null;
}

export interface FigmaIdentity {
  id: string;
  email: string;
  handle: string;
}

export interface AccessStatus {
  status: "checking" | "locked" | "unlocked";
  reason: string;
  identity: FigmaIdentity | null;
}

export interface FigmaTeam {
  id: string;
  name: string;
  url?: string;
  orgId?: string;
  planLabel?: string;
}

export interface FigmaOrg {
  id: string;
  name: string;
}

/** 对应 Figma 左上角空间下拉的一项：组织、无组织团队，或前端合成的个人空间（草稿 + 与我共享）。 */
export interface FigmaSpace {
  id: string;
  name: string;
  kind: "org" | "team" | "personal";
  badge: string;
  orgId: string;
  teamIds: string[];
}

export interface WorkspaceCatalog {
  orgs: FigmaOrg[];
  teams: FigmaTeam[];
  spaces: FigmaSpace[];
}

export interface BootstrapProgress {
  status: "idle" | "running" | "done" | "error";
  step: "idle" | "verify" | "spaces" | "files" | "done" | "error";
  title: string;
  detail: string;
  percent: number;
  error?: string | null;
}

export interface FigmaFile {
  key: string;
  name: string;
  projectId: string;
  projectName: string;
  teamId: string;
  teamName?: string;
  lastModified: string;
  thumbnailUrl?: string;
  editorType: string;
  downloaded?: boolean;
  downloadedAt?: string | null;
  savedPath?: string | null;
  migrationCategory?: "all-files" | "created-by-me" | "shared-with-me";
  source?: "team" | "drafts" | "shared";
}

export interface FigmaProject {
  id: string;
  name: string;
  teamId: string;
  teamName?: string;
  files: FigmaFile[];
  source?: "team" | "drafts" | "shared";
}

export interface InventoryWarning {
  source?: "team" | "drafts" | "shared";
  teamId: string;
  projectId: string;
  projectName: string;
  status: number | null;
  message: string;
}

export interface InventoryResult {
  projects: FigmaProject[];
  warnings: InventoryWarning[];
  refreshedAt?: string | null;
  /** 分源抓取时间：teamId / personal-space / shared-space → ISO 时间 */
  refreshedAtBySource?: Record<string, string>;
  cached?: boolean;
  /** 局部重试失败来源时的汇总；全量刷新不会带此字段 */
  retry?: {
    requested: number;
    recovered: number;
    failed: number;
  };
}

export interface InventoryLoadOptions {
  spaceId?: string;
  teamIds?: string[];
  includeDrafts?: boolean;
  includeShared?: boolean;
}

export interface InventoryProgress {
  status: "idle" | "loading" | "done";
  stage?: "idle" | "teams" | "drafts" | "shared" | "done";
  totalTeams: number;
  completedTeams: number;
  completedTeamIds: string[];
  projectCount: number;
  fileCount: number;
  startedAt: string | null;
  teamsComplete: boolean;
  draftsComplete: boolean;
  sharedComplete: boolean;
  scope?: {
    spaceId?: string;
    teamIds?: string[];
    includeDrafts?: boolean;
    includeShared?: boolean;
  };
}

export interface CreatorIndexProgress {
  status: "idle" | "running" | "done" | "error";
  totalFiles: number;
  completedFiles: number;
  failedFiles: number;
  rateLimited: boolean;
  message: string;
  ownFileKeys: string[];
}

export interface DownloadItem extends FigmaFile {
  status: "pending" | "downloading" | "paused" | "completed" | "failed" | "stopped";
  error: string | null;
  savedPath: string | null;
  phase: "queued" | "opening" | "loading" | "menu" | "preparing" | "transferring" | "saving" | "paused" | "completed" | "failed" | "stopped";
  phaseDetail?: string;
  phaseStartedAt?: string | null;
  progress: number;
  elapsedMs?: number;
  startedAt: string | null;
  finishedAt: string | null;
  estimatedDurationMs: number;
}

export interface DownloadJob {
  id: string;
  status: "running" | "paused" | "stopped" | "completed" | "completed_with_errors" | "failed";
  createdAt?: string;
  completedAt?: string | null;
  items: DownloadItem[];
  counts: Record<string, number>;
  progress: number;
  estimatedRemainingMs: number;
  /** 任务墙钟总耗时（进行中按 now-createdAt，结束后按 completedAt-createdAt） */
  elapsedMs?: number;
}

export interface DownloadHistoryEntry {
  key: string;
  name: string;
  teamId: string;
  teamName?: string | null;
  projectId: string;
  projectName?: string | null;
  editorType?: string | null;
  migrationCategory?: "all-files" | "created-by-me" | "shared-with-me";
  savedPath: string;
  downloadedAt: string | null;
  durationMs: number | null;
  bytes: number | null;
}
