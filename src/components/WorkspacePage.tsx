/**
 * [INPUT]: 依赖 shadcn 原语、LocalDataResetButton、缓存时间文案、团队/草稿/共享三来源渐进清单与本地下载领域契约
 * [OUTPUT]: 对外提供本地下载工作台：组织/空间树、侧栏空间+窄刷新、清单告警重试、下载中状态合并底栏、本地面板拆为「已选 / 下载中 / 历史」，入队成功后才提交清空已选状态
 * [POS]: components 的核心工作场景；顶栏三栏网格；账号状态合并为「已连接账号：名称 · 邮箱」单徽章；下载选择以服务端接纳结果为事务边界
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import {
  useMemo,
  useRef,
  useState,
  useEffect,
  type CSSProperties,
  type Dispatch,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type SetStateAction,
} from "react";
import {
  ArrowDownToLine,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronsDown,
  ChevronsUp,
  CircleAlert,
  ExternalLink,
  FileStack,
  FolderKanban,
  FolderOpen,
  History,
  LoaderCircle,
  Pause,
  Play,
  RefreshCw,
  Search,
  Share2,
  Square,
  SquareCheckBig,
  SquareMinus,
  Trash2,
  UserRound,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LocalDataResetButton } from "@/components/LocalDataResetButton";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { getFigmaProductLabel, ProductIcon } from "@/components/ProductIcon";
import { ThemeToggle } from "@/components/ThemeToggle";
import { WorkspaceTabs } from "@/components/WorkspaceTabs";
import { formatDate, formatDuration, formatElapsed, itemStatusLabels, jobStatusLabels, phaseLabels } from "@/lib/labels";
import { inventoryUpdatedLabel } from "@/lib/inventory-policy";
import type { AccessStatus, AppConfig, AuthStatus, CreatorIndexProgress, DownloadHistoryEntry, DownloadJob, FigmaFile, FigmaProject, FigmaSpace, FigmaTeam, InventoryProgress, InventoryWarning } from "@/lib/types";

interface WorkspacePageProps {
  config: AppConfig;
  auth: AuthStatus;
  accessStatus: AccessStatus;
  teams: FigmaTeam[];
  spaces: FigmaSpace[];
  activeSpaceId: string;
  onActiveSpaceChange: (spaceId: string) => void;
  projects: FigmaProject[];
  inventoryWarnings: InventoryWarning[];
  selected: Set<string>;
  job: DownloadJob | null;
  downloadHistory: DownloadHistoryEntry[];
  creatorIndex: CreatorIndexProgress;
  lastRefreshedAt: string | null;
  refreshedAtBySource?: Record<string, string>;
  inventoryLoading: boolean;
  inventoryProgress: InventoryProgress | null;
  busy: string | null;
  onSelectedChange: Dispatch<SetStateAction<Set<string>>>;
  onRefresh: () => void;
  /** 重试失败来源：不传/空=全部，传单项=只重试该 warning */
  onRetryInventoryWarnings: (warnings?: InventoryWarning[]) => void;
  onStartDownload: (files: FigmaFile[]) => Promise<boolean>;
  onPauseAll: () => void;
  onResumeAll: () => void;
  onClearAll: () => void;
  onPauseItem: (key: string) => void;
  onResumeItem: (key: string) => void;
  onClearItem: (key: string) => void;
  onRetry: () => void;
  onOpenFolder: () => void;
  onRevealFile: (savedPath: string) => void;
  onOpenSetup: () => void;
  onClearLocalData: () => void;
}

function spaceInitial(name: string) {
  const text = String(name || "").trim();
  return text ? text.slice(0, 1).toUpperCase() : "F";
}

interface TeamNode {
  id: string;
  name: string;
  projects: FigmaProject[];
}

const TREE_MIN_WIDTH = 340;
const TREE_DEFAULT_WIDTH = 420;
const TREE_MAX_WIDTH = 640;
/** 侧栏来源切换：单行分段控件，计数用角标，避免双行卡片式 Tab 撑高与数字溢出；选中态无投影。 */
const SOURCE_TAB_CLASS = "h-8 min-w-0 flex-1 items-center justify-center gap-1 rounded-md border-0 bg-transparent px-1.5 text-[12px] font-medium text-muted-foreground shadow-none hover:bg-transparent hover:text-foreground data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-none";
const SOURCE_TAB_COUNT_CLASS = "shrink-0 text-[10px] font-normal tabular-nums opacity-65";

function buildTeamTree(projects: FigmaProject[], teams: FigmaTeam[], includeEmptyTeams = false): TeamNode[] {
  const grouped = new Map<string, FigmaProject[]>();
  if (includeEmptyTeams) {
    for (const team of teams) grouped.set(team.id, []);
  }
  for (const project of projects) grouped.set(project.teamId, [...(grouped.get(project.teamId) || []), project]);
  return [...grouped].map(([teamId, teamProjects]) => ({
    id: teamId,
    name: teamProjects[0]?.teamName || teams.find((team) => team.id === teamId)?.name || `团队 ${teamId}`,
    projects: teamProjects,
  }));
}

function clampTreeWidth(width: number) {
  return Math.min(TREE_MAX_WIDTH, Math.max(TREE_MIN_WIDTH, width));
}

function formatBytes(bytes: number | null) {
  if (!bytes || bytes <= 0) return null;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
}

function itemBadgeVariant(status: string) {
  if (status === "completed") return "success" as const;
  if (status === "failed") return "danger" as const;
  if (status === "downloading") return "warning" as const;
  return "neutral" as const;
}

function migrationCategoryLabel(category?: FigmaFile["migrationCategory"]) {
  if (category === "created-by-me") return "我创建的";
  if (category === "shared-with-me") return "与我共享";
  if (category === "all-files") return "全部文件";
  return "历史目录";
}

/** 下载卡片路径：分类 / 团队 / 项目，对齐本机落盘目录结构。 */
function fileLocationPath(file: Pick<FigmaFile, "source" | "teamName" | "teamId" | "projectName" | "projectId" | "migrationCategory">, category?: FigmaFile["migrationCategory"]) {
  const root = migrationCategoryLabel(category || file.migrationCategory || "all-files");
  if (file.source === "drafts") return `${root} / 个人空间 / 草稿`;
  if (file.source === "shared") return `${root} / 直接共享`;
  const team = file.teamName || (file.teamId ? `团队 ${file.teamId}` : "未知团队");
  const project = file.projectName || (file.projectId ? `项目 ${file.projectId}` : "未知项目");
  return `${root} / ${team} / ${project}`;
}

function figmaFileUrl(file: Pick<FigmaFile, "key" | "editorType">) {
  const route = file.editorType === "figjam" ? "board" : file.editorType === "slides" ? "slides" : file.editorType === "buzz" ? "buzz" : "design";
  return `https://www.figma.com/${route}/${encodeURIComponent(file.key)}/`;
}

function inventoryWarningDestination(warning: InventoryWarning, teams: FigmaTeam[]) {
  if (warning.source === "drafts" || warning.source === "shared") {
    return { href: "https://www.figma.com/files", label: "打开 Figma 文件页" };
  }
  const teamUrl = teams.find((team) => team.id === warning.teamId)?.url;
  if (warning.projectId) {
    return {
      href: teamUrl ? `${teamUrl}/project/${encodeURIComponent(warning.projectId)}` : `https://www.figma.com/files/project/${encodeURIComponent(warning.projectId)}`,
      label: "打开 Figma 项目",
    };
  }
  return { href: teamUrl || "https://www.figma.com/files", label: teamUrl ? "打开 Figma 团队" : "打开 Figma 文件页" };
}

function inventoryWarningMessage(warning: InventoryWarning) {
  if (warning.status === 403) return "当前账号没有读取权限，请在 Figma 中确认项目权限或切换账号。";
  if (warning.status === 404) return "该来源可能已被移动或删除，请在 Figma 中确认。";
  if (warning.status === 429) return "Figma 请求频率受限，请稍后重新刷新列表。";
  return warning.message;
}

function identityLabel(identity?: { handle?: string | null; email?: string | null } | null) {
  const handle = identity?.handle?.trim();
  if (handle) return handle;
  const email = identity?.email?.trim();
  if (email) return email;
  return "";
}

/** 顶栏账号文案：名称 + 邮箱并排，同值去重，避免「muqi / 已连接」两枚徽章让人懵。 */
function connectedAccountText(identity?: { handle?: string | null; email?: string | null } | null) {
  const handle = identity?.handle?.trim() || "";
  const email = identity?.email?.trim() || "";
  if (handle && email && handle.toLowerCase() !== email.toLowerCase()) return `${handle} · ${email}`;
  return handle || email || "";
}

/** 历史列表只展示相对保存根的短路径，完整路径放 title。 */
function displaySavedPath(savedPath: string, downloadRoot?: string) {
  const full = savedPath || "";
  if (!full) return "";
  const root = (downloadRoot || "").replace(/\/+$/, "");
  if (root && (full === root || full.startsWith(`${root}/`))) {
    return full.slice(root.length).replace(/^\//, "") || ".";
  }
  const parts = full.split("/").filter(Boolean);
  if (parts.length <= 4) return full;
  return `…/${parts.slice(-3).join("/")}`;
}

export function WorkspacePage({
  config,
  auth,
  accessStatus,
  teams,
  spaces,
  activeSpaceId,
  onActiveSpaceChange,
  projects,
  inventoryWarnings,
  selected,
  job,
  downloadHistory,
  creatorIndex,
  lastRefreshedAt,
  refreshedAtBySource = {},
  inventoryLoading,
  inventoryProgress,
  busy,
  onSelectedChange,
  onRefresh,
  onRetryInventoryWarnings,
  onStartDownload,
  onPauseAll,
  onResumeAll,
  onClearAll,
  onPauseItem,
  onResumeItem,
  onClearItem,
  onRetry,
  onOpenFolder,
  onRevealFile,
  onOpenSetup,
  onClearLocalData,
}: WorkspacePageProps) {
  const [query, setQuery] = useState("");
  const [hideDownloaded, setHideDownloaded] = useState(true);
  const [treeCategory, setTreeCategory] = useState<"all-files" | "created-by-me" | "shared-with-me">("all-files");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [treeWidth, setTreeWidth] = useState(TREE_DEFAULT_WIDTH);
  // 本地面板三态：已选（待入队）/ 下载中（当前任务）/ 历史；点开始后清空已选并切到下载中。
  const [localView, setLocalView] = useState<"selected" | "queue" | "history">("selected");
  const [warningDialogOpen, setWarningDialogOpen] = useState(false);
  const [spaceMenuOpen, setSpaceMenuOpen] = useState(false);
  const treeResizeCleanup = useRef<(() => void) | null>(null);
  const selectedCategories = useRef(new Map<string, "all-files" | "created-by-me" | "shared-with-me">());
  const collapseSeeded = useRef(false);
  const spaceMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => () => treeResizeCleanup.current?.(), []);

  // 失败来源全部恢复后自动关弹窗，避免空列表还挂着。
  useEffect(() => {
    if (inventoryWarnings.length === 0 && warningDialogOpen) setWarningDialogOpen(false);
  }, [inventoryWarnings.length, warningDialogOpen]);

  useEffect(() => {
    if (!spaceMenuOpen) return undefined;
    const onPointerDown = (event: MouseEvent) => {
      if (!spaceMenuRef.current?.contains(event.target as Node)) setSpaceMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSpaceMenuOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [spaceMenuOpen]);

  // 清单首次到位时默认收起项目层，只露出团队骨架，避免 600+ 文件把首屏铺满。
  useEffect(() => {
    if (collapseSeeded.current || projects.length === 0) return;
    collapseSeeded.current = true;
    setCollapsed(new Set(projects.map((project) => `project-${project.id}`)));
  }, [projects]);

  const activeSpace = useMemo(
    () => spaces.find((space) => space.id === activeSpaceId) || spaces[0] || null,
    [spaces, activeSpaceId],
  );
  const activeTeamIdSet = useMemo(() => new Set(activeSpace?.teamIds || []), [activeSpace]);
  const scopedProjects = useMemo(() => {
    if (!activeSpace) return projects;
    // 草稿/共享是账号级来源，归「个人空间」；团队/组织空间只显示本空间团队文件，
    // 三个分类 Tab 的口径才能与所选空间一致，不再出现全账号数字混进团队视图。
    if (activeSpace.kind === "personal") {
      return projects.filter((project) => project.source === "drafts" || project.source === "shared");
    }
    return projects.filter((project) => {
      if (project.source === "drafts" || project.source === "shared") return false;
      if (activeTeamIdSet.size === 0) return true;
      return activeTeamIdSet.has(String(project.teamId));
    });
  }, [projects, activeSpace, activeTeamIdSet]);
  const scopedTeams = useMemo(() => {
    if (!activeSpace) return teams;
    if (activeTeamIdSet.size === 0) return teams;
    return teams.filter((team) => activeTeamIdSet.has(String(team.id)));
  }, [teams, activeSpace, activeTeamIdSet]);

  useEffect(() => {
    // 任务启动或暂停时仍停在「下载」面板，只刷新卡片状态。
    if (job?.status === "running" || job?.status === "paused") setLocalView("queue");
  }, [job?.id, job?.status]);

  const completedKeys = useMemo(() => new Set(job?.items.filter((item) => item.status === "completed").map((item) => item.key) || []), [job]);
  const allFiles = useMemo(() => scopedProjects.flatMap((project) => project.files), [scopedProjects]);
  const allFilesByKey = useMemo(() => new Map(allFiles.map((file) => [file.key, file])), [allFiles]);
  // 「全部」Tab 口径：个人空间即草稿+共享，其余空间只有团队文件（activeSpace 未就绪时排除账号级来源兜底）。
  const teamFiles = useMemo(
    () => (activeSpace?.kind === "personal" ? scopedProjects : scopedProjects.filter((project) => !["drafts", "shared"].includes(project.source || "team"))).flatMap((project) => project.files),
    [scopedProjects, activeSpace],
  );
  const sharedFiles = useMemo(() => scopedProjects.filter((project) => project.source === "shared").flatMap((project) => project.files), [scopedProjects]);
  const ownFileKeys = useMemo(() => new Set(creatorIndex.ownFileKeys), [creatorIndex.ownFileKeys]);
  // 「我创建的」徽标按当前空间口径计数；全账号识别进度只出现在悬浮提示里。
  const createdCount = useMemo(
    () => teamFiles.filter((file) => file.source === "drafts" || ownFileKeys.has(file.key)).length,
    [teamFiles, ownFileKeys],
  );
  const isDownloaded = (file: FigmaFile) => Boolean(file.downloaded || completedKeys.has(file.key));
  const selectedFiles = useMemo(() => allFiles.filter((file) => selected.has(file.key)), [allFiles, selected]);
  // 仅锁定队列里还在跑/等待的文件；已下载、失败、停止的都可再勾再下。
  const activeQueueKeys = useMemo(
    () => new Set(
      (job?.items || [])
        .filter((item) => ["pending", "downloading", "paused"].includes(item.status))
        .map((item) => item.key),
    ),
    [job],
  );
  // 已选栏：仅展示尚未入队的勾选项；点开始后会被清空。
  const downloadableSelectedFiles = useMemo(
    () => selectedFiles.filter((file) => !activeQueueKeys.has(file.key)),
    [selectedFiles, activeQueueKeys],
  );
  // 下载中栏：当前任务的全部条目（等待/进行/暂停/完成/失败），与已选栏彻底分离。
  const queueBoardEntries = useMemo(() => {
    return (job?.items || []).map((item) => {
      const file: FigmaFile = allFilesByKey.get(item.key) || {
        key: item.key,
        name: item.name,
        teamId: item.teamId,
        teamName: item.teamName,
        projectId: item.projectId,
        projectName: item.projectName,
        editorType: item.editorType,
        lastModified: "",
        downloaded: item.status === "completed",
        savedPath: item.savedPath || null,
        downloadedAt: null,
        migrationCategory: item.migrationCategory,
      };
      return { key: item.key, file, item };
    });
  }, [job?.items, allFilesByKey]);
  const queueActiveCount = useMemo(
    () => queueBoardEntries.filter(({ item }) => ["pending", "downloading", "paused"].includes(item.status)).length,
    [queueBoardEntries],
  );
  const historyItems = useMemo<DownloadHistoryEntry[]>(() => {
    const byKey = new Map(downloadHistory.map((entry) => [entry.key, { ...entry }]));
    for (const file of allFiles) {
      if (!isDownloaded(file) || !file.savedPath) continue;
      const recorded = byKey.get(file.key);
      byKey.set(file.key, {
        key: file.key,
        name: recorded?.name || file.name,
        teamId: recorded?.teamId || file.teamId,
        teamName: recorded?.teamName || file.teamName,
        projectId: recorded?.projectId || file.projectId,
        projectName: recorded?.projectName || file.projectName,
        editorType: recorded?.editorType || file.editorType,
        migrationCategory: recorded?.migrationCategory,
        savedPath: recorded?.savedPath || file.savedPath,
        downloadedAt: recorded?.downloadedAt || file.downloadedAt || null,
        durationMs: recorded?.durationMs || null,
        bytes: recorded?.bytes || null,
      });
    }
    return [...byKey.values()].sort((left, right) => new Date(right.downloadedAt || 0).getTime() - new Date(left.downloadedAt || 0).getTime());
  }, [allFiles, downloadHistory, completedKeys]);

  const filteredProjects = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return scopedProjects
      .map((project) => ({
        ...project,
        files: project.files.filter((file) => {
          if (hideDownloaded && isDownloaded(file)) return false;
          return !normalized || `${project.name} ${file.name}`.toLowerCase().includes(normalized);
        }),
      }))
      .filter((project) => project.files.length > 0);
  }, [scopedProjects, query, hideDownloaded, completedKeys]);

  const allCategoryProjects = useMemo(
    () => (activeSpace?.kind === "personal" ? filteredProjects : filteredProjects.filter((project) => !["drafts", "shared"].includes(project.source || "team"))),
    [filteredProjects, activeSpace],
  );
  const createdProjects = useMemo(() => filteredProjects
    .filter((project) => project.source !== "shared")
    .map((project) => ({ ...project, files: project.files.filter((file) => file.source === "drafts" || ownFileKeys.has(file.key)) }))
    .filter((project) => project.files.length > 0), [filteredProjects, ownFileKeys]);
  const sharedProjects = useMemo(() => filteredProjects.filter((project) => project.source === "shared"), [filteredProjects]);
  const teamStageLoading = inventoryLoading && inventoryProgress?.stage === "teams";
  // 空间已匹配的团队在抓取完成前也要露出骨架，便于看到逐队进度。
  const showEmptyTeamShells = Boolean(
    (activeSpace?.kind === "org" || activeSpace?.kind === "team" || teamStageLoading) && !query.trim(),
  );
  const allTree = useMemo(() => buildTeamTree(allCategoryProjects, scopedTeams, showEmptyTeamShells), [allCategoryProjects, scopedTeams, showEmptyTeamShells]);
  const createdTree = useMemo(() => buildTeamTree(createdProjects, scopedTeams, activeSpace?.kind === "org" || activeSpace?.kind === "team"), [createdProjects, scopedTeams, activeSpace?.kind]);
  const sharedTree = useMemo(() => buildTeamTree(sharedProjects, scopedTeams), [sharedProjects, scopedTeams]);
  const tree = treeCategory === "created-by-me" ? createdTree : treeCategory === "shared-with-me" ? sharedTree : allTree;
  const loadingTeamIdSet = useMemo(() => {
    if (!teamStageLoading) return new Set<string>();
    const scopeIds = (inventoryProgress?.scope?.teamIds || []).map(String);
    const completed = new Set((inventoryProgress?.completedTeamIds || []).map(String));
    // 进度 scope 里尚未完成的团队 = 正在/等待获取。
    return new Set(scopeIds.filter((id) => !completed.has(id)));
  }, [teamStageLoading, inventoryProgress?.scope?.teamIds, inventoryProgress?.completedTeamIds]);
  const activeVisibleFiles = useMemo(() => tree.flatMap((team) => team.projects.flatMap((project) => project.files)), [tree]);
  const activeVisibleCount = activeVisibleFiles.length;
  const selectableVisibleFiles = useMemo(
    () => activeVisibleFiles.filter((file) => !activeQueueKeys.has(file.key)),
    [activeVisibleFiles, activeQueueKeys],
  );
  const activeSelectedCount = selectableVisibleFiles.filter((file) => selected.has(file.key)).length;
  const allVisibleSelected = selectableVisibleFiles.length > 0 && activeSelectedCount === selectableVisibleFiles.length;
  const someVisibleSelected = activeSelectedCount > 0 && !allVisibleSelected;
  const activeTreeNodeIds = useMemo(() => tree.flatMap((team) => [
    `team-${team.id}`,
    ...team.projects.map((project) => `project-${project.id}`),
  ]), [tree]);
  const allTreeNodesExpanded = activeTreeNodeIds.length > 0 && activeTreeNodeIds.every((id) => !collapsed.has(id));

  function toggleCollapsed(id: string) {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleFiles(files: FigmaFile[]) {
    if (!files.length) return;
    const next = new Set(selected);
    const candidates = files.filter((file) => !activeQueueKeys.has(file.key) || next.has(file.key));
    if (!candidates.length) return;
    const shouldSelect = candidates.some((file) => !next.has(file.key));
    for (const file of candidates) {
      if (shouldSelect) {
        if (activeQueueKeys.has(file.key)) continue;
        next.add(file.key);
        selectedCategories.current.set(file.key, treeCategory);
      } else {
        next.delete(file.key);
        selectedCategories.current.delete(file.key);
      }
    }
    onSelectedChange(next);
    setLocalView("selected");
  }

  function toggleAllVisibleFiles() {
    const next = new Set(selected);
    const candidates = activeVisibleFiles.filter((file) => !activeQueueKeys.has(file.key) || next.has(file.key));
    if (!candidates.length) return;
    const allSelected = candidates.every((file) => next.has(file.key));
    for (const file of candidates) {
      if (allSelected) {
        next.delete(file.key);
        selectedCategories.current.delete(file.key);
      } else if (!activeQueueKeys.has(file.key)) {
        next.add(file.key);
        selectedCategories.current.set(file.key, treeCategory);
      }
    }
    onSelectedChange(next);
    setLocalView("selected");
  }

  function toggleAllTreeNodes() {
    const activeNodeIds = new Set(activeTreeNodeIds);
    setCollapsed((current) => allTreeNodesExpanded
      ? new Set([...current, ...activeTreeNodeIds])
      : new Set([...current].filter((id) => !activeNodeIds.has(id))));
  }

  function groupState(files: FigmaFile[]) {
    // 仅队列中未完成的文件暂不可勾；已下载的仍参与全选/再下。
    const selectable = files.filter((file) => !activeQueueKeys.has(file.key));
    if (selectable.length === 0) {
      return { checked: false, indeterminate: false };
    }
    const count = selectable.filter((file) => selected.has(file.key)).length;
    return { checked: count === selectable.length, indeterminate: count > 0 && count < selectable.length };
  }

  function removeSelected(key: string) {
    const next = new Set(selected);
    next.delete(key);
    selectedCategories.current.delete(key);
    onSelectedChange(next);
  }

  function clearSelected() {
    selectedCategories.current.clear();
    onSelectedChange(new Set());
  }

  async function startSelectedDownload() {
    const files = downloadableSelectedFiles.map((file) => ({
      ...file,
      migrationCategory: selectedCategories.current.get(file.key) || "all-files",
    }));
    if (!files.length) return;
    // 以服务端接纳入队为事务提交点：失败时保留整批选择；成功后只移除本次已发送项，
    // 请求期间用户新勾选的文件继续留在「已选」。
    const accepted = await onStartDownload(files);
    if (!accepted) return;
    const acceptedKeys = new Set(files.map((file) => file.key));
    for (const file of files) selectedCategories.current.delete(file.key);
    onSelectedChange((current) => new Set([...current].filter((key) => !acceptedKeys.has(key))));
    setLocalView("queue");
  }

  function renderSelectedFileCard(file: FigmaFile, index: number) {
    return (
      <div key={file.key} className="group rounded-lg border border-border bg-card p-3 transition hover:bg-muted/45">
        <div className="flex items-center gap-3">
          <span className="w-5 shrink-0 text-right text-[10px] tabular-nums text-subtle">{index + 1}</span>
          <div className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted">
            {file.thumbnailUrl ? (
              <>
                <img src={file.thumbnailUrl} alt="" className="h-full w-full object-cover" />
                <span className="absolute bottom-0.5 right-0.5 rounded border border-border/80 bg-card/95 p-0.5">
                  <ProductIcon editorType={file.editorType} size={12} />
                </span>
              </>
            ) : (
              <ProductIcon editorType={file.editorType} size={18} />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm text-foreground">{file.name}</p>
            <p className="mt-1 truncate text-[11px] text-muted-foreground" title={fileLocationPath(file, selectedCategories.current.get(file.key) || file.migrationCategory)}>
              {fileLocationPath(file, selectedCategories.current.get(file.key) || file.migrationCategory)}
            </p>
            <p className="mt-0.5 truncate text-[10px] text-subtle">
              {getFigmaProductLabel(file.editorType)}
              {file.source === "shared" ? " · 直接共享" : file.source === "drafts" ? " · 个人草稿" : ""}
            </p>
          </div>
          <Badge variant="neutral">待下载</Badge>
          <Button
            variant="ghost"
            size="icon"
            className="h-9 w-9 text-muted-foreground hover:bg-rose-400/10 hover:text-rose-300"
            onClick={() => removeSelected(file.key)}
            aria-label={`移除 ${file.name}`}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </div>
    );
  }

  function renderQueueFileCard(
    entry: { key: string; file: FigmaFile; item: DownloadJob["items"][number] },
    index: number,
  ) {
    const { key, file, item } = entry;
    const itemRunning = item.status === "pending" || item.status === "downloading";
    const itemPaused = item.status === "paused";
    const itemFailed = item.status === "failed";
    const itemCompleted = item.status === "completed";
    const showProgress = ["pending", "downloading", "paused"].includes(item.status);
    return (
      <div
        key={key}
        className={`group rounded-lg border p-3 transition ${
          itemCompleted
            ? "border-emerald-300/15 bg-emerald-300/[0.025]"
            : itemFailed
              ? "border-rose-300/20 bg-rose-300/[0.025]"
              : "border-border bg-card hover:bg-muted/45"
        }`}
      >
        <div className="flex items-center gap-3">
          <span className="w-5 shrink-0 text-right text-[10px] tabular-nums text-subtle">{index + 1}</span>
          <div className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted">
            {file.thumbnailUrl ? (
              <>
                <img src={file.thumbnailUrl} alt="" className="h-full w-full object-cover" />
                <span className="absolute bottom-0.5 right-0.5 rounded border border-border/80 bg-card/95 p-0.5">
                  <ProductIcon editorType={file.editorType} size={12} />
                </span>
              </>
            ) : (
              <ProductIcon editorType={file.editorType} size={18} />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm text-foreground">{file.name}</p>
            <p className="mt-1 truncate text-[11px] text-muted-foreground" title={fileLocationPath(file, item.migrationCategory || file.migrationCategory)}>
              {fileLocationPath(file, item.migrationCategory || file.migrationCategory)}
            </p>
            <p className="mt-0.5 truncate text-[10px] text-subtle">
              {getFigmaProductLabel(file.editorType)}
              {file.source === "shared" ? " · 直接共享" : file.source === "drafts" ? " · 个人草稿" : ""}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {item.status === "downloading" && <LoaderCircle className="mr-0.5 h-3.5 w-3.5 animate-spin text-amber-300" />}
            <Badge variant={itemBadgeVariant(item.status)}>
              {item.status === "downloading" ? `${itemStatusLabels[item.status]} ${item.progress}%` : itemStatusLabels[item.status]}
            </Badge>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            {itemFailed && (
              <a
                className={buttonVariants({ variant: "secondary", size: "sm", className: "h-8 px-2.5" })}
                href={figmaFileUrl(file)}
                target="_blank"
                rel="noreferrer"
              >
                打开文件
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
            {itemRunning && (
              <Button size="icon" variant="ghost" className="h-8 w-8" disabled={busy === `pause-${item.key}`} onClick={() => onPauseItem(item.key)} aria-label={`暂停 ${file.name}`} title="暂停">
                <Pause className="h-3.5 w-3.5" />
              </Button>
            )}
            {itemPaused && (
              <Button size="icon" variant="ghost" className="h-8 w-8" disabled={busy === `resume-${item.key}`} onClick={() => onResumeItem(item.key)} aria-label={`继续 ${file.name}`} title="继续（从头重新生成）">
                <Play className="h-3.5 w-3.5" />
              </Button>
            )}
            {itemCompleted && item.savedPath && (
              <Button size="icon" variant="ghost" className="h-8 w-8" disabled={busy === "reveal-file"} onClick={() => onRevealFile(item.savedPath!)} aria-label={`在 Finder 中显示 ${file.name}`} title="在 Finder 中显示">
                <FolderOpen className="h-4 w-4" />
              </Button>
            )}
            <a className="rounded-lg p-2 text-subtle opacity-0 transition hover:bg-muted hover:text-foreground group-hover:opacity-100 focus:opacity-100" href={figmaFileUrl(file)} target="_blank" rel="noreferrer" aria-label="在 Figma 中打开">
              <ExternalLink className="h-4 w-4" />
            </a>
            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8 hover:bg-rose-400/10 hover:text-rose-300"
              disabled={busy === `clear-${item.key}`}
              onClick={() => onClearItem(item.key)}
              aria-label={`清除任务 ${file.name}`}
              title="清除任务"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
        <div className="ml-8 mt-3 border-t border-border pt-3">
          {/* 完成态：路径与耗时同一行左右对齐，避免错落 */}
          <div className="flex items-center justify-between gap-3 text-[11px]">
            {itemCompleted ? (
              item.savedPath ? (
                <p className="min-w-0 flex-1 truncate text-[10px] leading-4 text-subtle" title={item.savedPath}>
                  {displaySavedPath(item.savedPath, config.downloadPath)}
                </p>
              ) : (
                <span className="min-w-0 flex-1" />
              )
            ) : (
              <span className={itemFailed ? "text-rose-300" : "text-muted-foreground"}>
                {phaseLabels[item.phase] || item.phase}
              </span>
            )}
            <span className="flex shrink-0 items-center gap-2 tabular-nums text-subtle">
              {(item.elapsedMs || 0) > 0 && (item.status === "downloading" || itemCompleted || itemFailed) && (
                <span title="该文件从开始到当前/结束的耗时">
                  {item.status === "downloading" ? "已用" : "耗时"} {formatElapsed(item.elapsedMs || 0)}
                </span>
              )}
              <span>{item.progress}%</span>
            </span>
          </div>
          {/* 完成态 phaseDetail 多为「下载完成」，与徽标重复；进行中/失败才展示细节 */}
          {item.phaseDetail && !itemCompleted && (
            <p className="mt-1 text-[10px] leading-4 text-subtle" title={item.phaseDetail}>
              {item.phaseDetail}
            </p>
          )}
          {showProgress && (
            <div className="mt-2">
              <Progress value={item.progress} />
            </div>
          )}
          {item.error && <p className="mt-2 text-[10px] leading-4 text-rose-300">{item.error}</p>}
        </div>
      </div>
    );
  }

  function handleTreeResizeMouseDown(event: ReactMouseEvent<HTMLDivElement>) {
    event.preventDefault();
    treeResizeCleanup.current?.();
    const startX = event.clientX;
    const startWidth = treeWidth;
    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const handleMouseMove = (moveEvent: MouseEvent) => {
      setTreeWidth(clampTreeWidth(startWidth + moveEvent.clientX - startX));
    };
    const cleanup = () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", cleanup);
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
      treeResizeCleanup.current = null;
    };

    treeResizeCleanup.current = cleanup;
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", cleanup);
  }

  function handleTreeResizeKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      setTreeWidth((current) => clampTreeWidth(current + (event.key === "ArrowLeft" ? -16 : 16)));
    }
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      setTreeWidth(event.key === "Home" ? TREE_MIN_WIDTH : TREE_MAX_WIDTH);
    }
  }

  const jobRunning = job?.status === "running";
  const jobActive = jobRunning || job?.status === "paused";
  const totalTeams = inventoryProgress?.totalTeams || 0;
  const loadedTeams = inventoryProgress?.completedTeams || 0;
  const teamPercent = totalTeams ? Math.round((loadedTeams / totalTeams) * 100) : 0;
  const teamsComplete = Boolean(inventoryProgress?.teamsComplete || ["drafts", "shared", "done"].includes(inventoryProgress?.stage || ""));
  const draftsComplete = Boolean(inventoryProgress?.draftsComplete || ["shared", "done"].includes(inventoryProgress?.stage || ""));
  const sharedComplete = Boolean(inventoryProgress?.sharedComplete || inventoryProgress?.stage === "done");
  const inventoryPercent = inventoryProgress?.stage === "teams"
    ? Math.round(teamPercent * 0.7)
    : inventoryProgress?.stage === "drafts"
      ? 82
      : inventoryProgress?.stage === "shared"
        ? 94
        : inventoryProgress?.stage === "done" ? 100 : 0;
  const inventoryStageLabel = inventoryProgress?.stage === "drafts"
    ? "阶段 2/3 · 团队文件已可用，正在获取个人草稿"
    : inventoryProgress?.stage === "shared"
      ? "阶段 3/3 · 团队与草稿已可用，正在获取与你共享的文件"
      : `阶段 1/3 · 正在获取团队文件 ${loadedTeams}/${totalTeams || "…"}`;
  const activeCategoryLoading = treeCategory === "all-files"
    ? inventoryLoading && !teamsComplete
    : treeCategory === "created-by-me"
      ? (inventoryLoading && !draftsComplete) || creatorIndex.status === "running"
      : inventoryLoading && !sharedComplete;
  const activeLoadingTitle = treeCategory === "all-files"
    ? "正在获取团队文件"
    : treeCategory === "created-by-me"
      ? teamsComplete ? "正在识别你创建的文件" : "团队文件就绪后开始识别创建者"
      : draftsComplete ? "正在获取与你共享的文件" : "正在等待前序来源完成";
  const connectedIdentity = accessStatus.identity || auth.identity;
  const accountText = connectedAccountText(connectedIdentity) || identityLabel(connectedIdentity);
  const accountBadgeLabel = auth.status === "connected"
    ? (accountText ? `已连接账号：${accountText}` : "已连接")
    : (accountText ? `本机缓存 · ${accountText}` : "本机缓存");

  return (
    <main className="flex min-h-screen flex-col bg-background lg:h-screen lg:overflow-hidden">
      {/* 左品牌 · 中页面 Tab · 右操作，三栏网格保证 Tab 视觉居中。 */}
      <header className="sticky top-0 z-40 grid h-16 shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 border-b border-border bg-card/95 px-4 backdrop-blur sm:px-5">
        <div className="flex min-w-0 items-center gap-3 justify-self-start">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-card">
            <svg viewBox="0 0 32 32" className="h-5 w-5" aria-hidden><path d="M7 6h10a4 4 0 0 1 0 8h-6a4 4 0 0 0 0 8h12" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" className="text-blue-500" /><path d="m19 18 4 4-4 4" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="text-emerald-500" /></svg>
          </div>
          <div className="min-w-0">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h1 className="shrink-0 text-sm font-semibold text-foreground">Figma Export Local</h1>
              <Badge
                variant={auth.status === "connected" ? "success" : "neutral"}
                className="max-w-[min(100%,22rem)] truncate"
                title={accountBadgeLabel}
              >
                {accountBadgeLabel}
              </Badge>
            </div>
            <p className="truncate text-[11px] text-subtle" title={activeSpace ? `当前空间：${activeSpace.name}` : undefined}>
              {activeSpace?.kind === "personal"
                ? `个人空间 · ${teamFiles.length} 个文件（草稿与共享） · ${inventoryUpdatedLabel(lastRefreshedAt)}`
                : `${activeSpace ? `${activeSpace.name} · ` : ""}${scopedTeams.length} 个团队 · ${teamFiles.length} 个团队文件 · ${inventoryUpdatedLabel(lastRefreshedAt)}`}
            </p>
          </div>
        </div>
        <div className="justify-self-center">
          <WorkspaceTabs active="workspace" canOpenWorkspace onOpenWorkspace={() => {}} onOpenSetup={onOpenSetup} />
        </div>
        <div className="flex items-center justify-end gap-2 justify-self-end">
          <LocalDataResetButton busy={busy === "clear-local-data"} onClear={onClearLocalData} />
          <ThemeToggle />
        </div>
      </header>

      {/* 清单告警详情：支持全部/单项重新获取，成功项会从列表消失 */}
      {inventoryWarnings.length > 0 && (
        <Dialog open={warningDialogOpen} onOpenChange={setWarningDialogOpen}>
          <DialogContent className="max-w-3xl p-0">
            <DialogHeader className="border-b border-border px-5 py-4 pr-16">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <DialogTitle>未完整读取的来源</DialogTitle>
                  <DialogDescription>刷新列表时，以下团队或项目未能读取；已成功载入的文件不受影响。</DialogDescription>
                </div>
                <Button
                  size="sm"
                  className="shrink-0"
                  disabled={inventoryLoading || Boolean(busy?.startsWith("retry-warning"))}
                  onClick={() => onRetryInventoryWarnings(inventoryWarnings)}
                >
                  {busy === "retry-warnings"
                    ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                    : <RefreshCw className="h-3.5 w-3.5" />}
                  {busy === "retry-warnings" ? "重新获取中…" : `全部重新获取（${inventoryWarnings.length}）`}
                </Button>
              </div>
            </DialogHeader>
            <div className="space-y-4 p-5">
              <div className="rounded-lg bg-warning-surface px-4 py-3 text-xs leading-5 text-warning-foreground">
                <strong>这不是下载失败。</strong> 这些来源的文件尚未进入下载清单。可先「重新获取」；若仍是权限问题，再打开对应 Figma 来源检查。
              </div>
              <div className="space-y-2">
                {inventoryWarnings.map((warning) => {
                  const destination = inventoryWarningDestination(warning, teams);
                  const warningBusyKey = `retry-warning-${warning.source || "team"}-${warning.teamId}-${warning.projectId}`;
                  const retryingThis = busy === warningBusyKey;
                  const retryingAny = Boolean(busy?.startsWith("retry-warning"));
                  return (
                    <div key={`${warning.source || "team"}-${warning.teamId}-${warning.projectId}`} className="flex items-start gap-3 rounded-lg border border-border bg-card p-4">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-warning-surface text-warning-foreground"><CircleAlert className="h-4 w-4" /></div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-medium text-foreground">{warning.projectName}</p>
                          {warning.status && <Badge variant="warning">HTTP {warning.status}</Badge>}
                        </div>
                        <p className="mt-1 text-xs leading-5 text-muted-foreground">{inventoryWarningMessage(warning)}</p>
                      </div>
                      <div className="flex shrink-0 flex-col items-stretch gap-2 sm:flex-row sm:items-center">
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={inventoryLoading || retryingAny}
                          onClick={() => onRetryInventoryWarnings([warning])}
                        >
                          {retryingThis
                            ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                            : <RefreshCw className="h-3.5 w-3.5" />}
                          {retryingThis ? "获取中…" : "重新获取"}
                        </Button>
                        <a className={buttonVariants({ variant: "secondary", size: "sm" })} href={destination.href} target="_blank" rel="noreferrer">
                          {destination.label}
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}

      <div className="workspace-grid grid min-h-0 flex-1 grid-cols-1" style={{ "--tree-width": `${treeWidth}px` } as CSSProperties}>
        <aside className="relative flex min-h-[420px] flex-col border-b border-border bg-card lg:min-h-0 lg:border-b-0 lg:border-r">
          <div className="space-y-3 border-b border-border p-3">
            <div className="relative" ref={spaceMenuRef}>
              {/* 空间切换 + 窄刷新；告警收成刷新旁图标角标，不常驻占宽 */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-lg border border-border bg-card px-2.5 text-left transition hover:bg-muted/70"
                  aria-haspopup="listbox"
                  aria-expanded={spaceMenuOpen}
                  onClick={() => setSpaceMenuOpen((open) => !open)}
                >
                  <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white ${activeSpace?.kind === "org" ? "bg-fuchsia-500" : activeSpace?.kind === "personal" ? "bg-emerald-600" : "bg-blue-500"}`}>
                    {spaceInitial(activeSpace?.name || "F")}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                    {activeSpace?.name || (spaces.length ? "选择组织 / 团队" : "尚未发现空间")}
                  </span>
                  {activeSpace?.badge && (
                    <span className="shrink-0 rounded-md border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground">{activeSpace.badge}</span>
                  )}
                  <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition ${spaceMenuOpen ? "rotate-180" : ""}`} />
                </button>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-10 w-auto gap-1.5 px-2.5 text-xs"
                    disabled={inventoryLoading || busy === "inventory"}
                    onClick={onRefresh}
                    title={`重新发现组织 / 团队并刷新左侧列表 · ${
                      inventoryLoading || busy === "inventory"
                        ? `整体 ${inventoryPercent}%`
                        : inventoryUpdatedLabel(lastRefreshedAt)
                    }`}
                    aria-label={inventoryLoading || busy === "inventory" ? "正在刷新列表" : "刷新列表"}
                  >
                    {inventoryLoading || busy === "inventory"
                      ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                      : <RefreshCw className="h-3.5 w-3.5" />}
                    {inventoryLoading || busy === "inventory" ? "刷新中" : "刷新"}
                  </Button>
                  {!inventoryLoading && busy !== "inventory" && inventoryWarnings.length > 0 && (
                    <button
                      type="button"
                      className="relative inline-flex h-10 w-10 items-center justify-center rounded-lg border border-warning-border bg-warning-surface text-warning-foreground transition hover:brightness-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warning-muted/45"
                      onClick={() => setWarningDialogOpen(true)}
                      title={`有 ${inventoryWarnings.length} 个来源未完整读取，点击查看详情`}
                      aria-label={`有 ${inventoryWarnings.length} 个来源未完整读取，查看详情`}
                    >
                      <CircleAlert className="h-4 w-4" />
                      <span className="absolute -right-1 -top-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-warning-foreground px-1 text-[10px] font-semibold leading-none text-warning-surface">
                        {inventoryWarnings.length > 99 ? "99+" : inventoryWarnings.length}
                      </span>
                    </button>
                  )}
                </div>
              </div>
              {spaceMenuOpen && (
                <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-30 overflow-hidden rounded-lg border border-border bg-popover shadow-lg" role="listbox" aria-label="组织与团队空间">
                  <div className="max-h-72 overflow-y-auto p-1.5">
                    {spaces.length === 0 ? (
                      <p className="px-2 py-3 text-xs text-muted-foreground">还没有空间。点右侧「刷新」重新发现。</p>
                    ) : (
                      <>
                        <p className="px-2 pb-1.5 pt-1 text-[10px] leading-4 text-muted-foreground">
                          切换后左侧树只显示该空间的文件；个人草稿与共享文件在「个人空间」。清单已在后台拉全量，无需重抓。
                        </p>
                        {spaces.map((space) => {
                          const selectedSpace = space.id === (activeSpace?.id || "");
                          const teamCount = space.teamIds?.length || 0;
                          return (
                            <button
                              key={space.id}
                              type="button"
                              role="option"
                              aria-selected={selectedSpace}
                              className={`flex w-full items-center gap-2 rounded-md px-2 py-2 text-left transition ${selectedSpace ? "bg-muted" : "hover:bg-muted/70"}`}
                              onClick={() => {
                                onActiveSpaceChange(space.id);
                                setSpaceMenuOpen(false);
                              }}
                            >
                              <span className="w-4 shrink-0 text-foreground">{selectedSpace ? <Check className="h-3.5 w-3.5" /> : null}</span>
                              <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white ${space.kind === "org" ? "bg-fuchsia-500" : space.kind === "personal" ? "bg-emerald-600" : "bg-blue-500"}`}>
                                {spaceInitial(space.name)}
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm text-foreground">{space.name}</span>
                                <span className="block text-[10px] text-muted-foreground">
                                  {space.kind === "org" ? `${teamCount} 个团队` : space.kind === "personal" ? "个人草稿 · 与我共享" : "独立团队"}
                                </span>
                              </span>
                              <span className="shrink-0 rounded-md border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground">{space.badge}</span>
                            </button>
                          );
                        })}
                      </>
                    )}
                  </div>
                </div>
              )}
              {/* 空闲时一行小字时间；刷新中展开进度，避免第二块全宽按钮 */}
              {inventoryLoading || busy === "inventory" ? (
                <div className="mt-2 space-y-2 overflow-hidden rounded-lg border border-blue-200 bg-blue-50 px-3 py-2.5 dark:border-blue-400/20 dark:bg-blue-400/[0.06]">
                  <div className="flex items-center justify-between gap-2 text-[11px] leading-4 text-blue-800 dark:text-blue-200">
                    <span className="min-w-0 truncate">{inventoryStageLabel}</span>
                    <span className="shrink-0 tabular-nums">整体 {inventoryPercent}%</span>
                  </div>
                  <Progress value={inventoryPercent} />
                  <div className="flex items-center justify-between gap-2 text-[10px] tabular-nums text-muted-foreground">
                    <span>已可用 {inventoryProgress?.fileCount || 0} 个文件</span>
                    <span>
                      {inventoryProgress?.stage === "teams"
                        ? `团队 ${loadedTeams}/${totalTeams || "…"}`
                        : inventoryProgress?.stage === "drafts"
                          ? "草稿获取中"
                          : inventoryProgress?.stage === "shared"
                            ? "共享获取中"
                            : "收尾中"}
                    </span>
                  </div>
                </div>
              ) : (
                <p className="mt-1.5 truncate px-0.5 text-[10px] leading-4 text-muted-foreground">
                  {inventoryUpdatedLabel(lastRefreshedAt)}
                </p>
              )}
            </div>
            <div className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-subtle" /><Input className="h-9 pl-9 text-xs" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索项目或文件" /></div>
            <Tabs value={treeCategory} onValueChange={(value) => setTreeCategory(value as typeof treeCategory)}>
              <TabsList className="grid h-9 w-full grid-cols-3 gap-0.5 rounded-lg border border-border bg-muted p-0.5 shadow-none" aria-label="文件分类">
                <TabsTrigger
                  value="all-files"
                  className={SOURCE_TAB_CLASS}
                  title={teamsComplete ? `全部文件 ${teamFiles.length}` : `已可用 ${teamFiles.length} · 团队 ${loadedTeams}/${totalTeams || "…"}`}
                >
                  <FileStack className="h-3 w-3 shrink-0 opacity-70" />
                  <span className="min-w-0 truncate">全部</span>
                  <span className={SOURCE_TAB_COUNT_CLASS}>
                    {!teamsComplete && inventoryLoading
                      ? `${loadedTeams}/${totalTeams || "…"}`
                      : teamFiles.length}
                  </span>
                </TabsTrigger>
                <TabsTrigger
                  value="created-by-me"
                  className={SOURCE_TAB_CLASS}
                  title={
                    creatorIndex.status === "running"
                      ? `当前空间我创建的 ${createdCount} · 全账号识别 ${creatorIndex.completedFiles}/${creatorIndex.totalFiles}`
                      : !teamsComplete
                        ? "等待团队文件就绪后识别创建者"
                        : `当前空间我创建的 ${createdCount}`
                  }
                >
                  {creatorIndex.status === "running"
                    ? <LoaderCircle className="h-3 w-3 shrink-0 animate-spin opacity-70" />
                    : <UserRound className="h-3 w-3 shrink-0 opacity-70" />}
                  <span className="min-w-0 truncate">我创建的</span>
                  <span className={SOURCE_TAB_COUNT_CLASS}>
                    {creatorIndex.status === "running"
                      ? createdCount
                      : !teamsComplete
                        ? "…"
                        : createdCount}
                  </span>
                </TabsTrigger>
                <TabsTrigger
                  value="shared-with-me"
                  className={SOURCE_TAB_CLASS}
                  title={
                    sharedComplete
                      ? `与我共享 ${sharedFiles.length}`
                      : inventoryProgress?.stage === "shared"
                        ? `与我共享 ${sharedFiles.length} · 获取中`
                        : "等待获取共享文件"
                  }
                >
                  {!sharedComplete && inventoryLoading
                    ? <LoaderCircle className="h-3 w-3 shrink-0 animate-spin opacity-70" />
                    : <Share2 className="h-3 w-3 shrink-0 opacity-70" />}
                  <span className="min-w-0 truncate">共享</span>
                  <span className={SOURCE_TAB_COUNT_CLASS}>
                    {!sharedComplete && !sharedFiles.length ? "…" : sharedFiles.length}
                  </span>
                </TabsTrigger>
              </TabsList>
            </Tabs>
            {treeCategory === "created-by-me" && creatorIndex.status === "running" && (
              <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 dark:border-blue-400/20 dark:bg-blue-400/[0.06]">
                <div className="mb-2 flex items-center justify-between gap-2 text-[10px] text-blue-800 dark:text-blue-200">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <LoaderCircle className="h-3 w-3 shrink-0 animate-spin" />
                    <span className="truncate">正在识别创建者 · 已显示 {creatorIndex.ownFileKeys.length}</span>
                  </span>
                  <span className="shrink-0 tabular-nums">{creatorIndex.completedFiles}/{creatorIndex.totalFiles}</span>
                </div>
                <Progress value={creatorIndex.totalFiles ? Math.round((creatorIndex.completedFiles / creatorIndex.totalFiles) * 100) : 0} />
              </div>
            )}
            {treeCategory === "created-by-me" && creatorIndex.status === "error" && (
              <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[10px] leading-4 text-rose-700 dark:border-rose-400/20 dark:bg-rose-400/[0.06] dark:text-rose-200">
                <CircleAlert className="mt-0.5 h-3 w-3 shrink-0" />
                {creatorIndex.message}
              </div>
            )}
            {treeCategory === "shared-with-me" && (
              <div className="rounded-lg border border-border bg-muted px-3 py-2 text-[10px] leading-4 text-muted-foreground">
                从最近访问中识别，并已排除团队文件与个人草稿。
              </div>
            )}
            <div className="flex items-center justify-between">
              <Label className="flex cursor-pointer items-center gap-2 text-xs normal-case tracking-normal text-muted-foreground">
                <Checkbox checked={hideDownloaded} onChange={() => setHideDownloaded((value) => !value)} />隐藏已下载
              </Label>
              <span className="text-xs text-muted-foreground">{activeVisibleCount} 可见</span>
            </div>
            <div className="grid grid-cols-2 gap-2 border-t border-border pt-3">
              <Button
                className={`h-9 justify-start px-3 text-xs ${allVisibleSelected ? "border-primary bg-primary text-primary-foreground hover:bg-primary/85" : someVisibleSelected ? "border-foreground/30 bg-muted text-foreground" : ""}`}
                size="sm"
                variant="secondary"
                aria-pressed={allVisibleSelected ? true : someVisibleSelected ? "mixed" : false}
                disabled={activeVisibleCount === 0}
                title={allVisibleSelected
                  ? `取消选择当前可见的 ${activeVisibleCount} 个文件`
                  : jobActive
                    ? `下载进行中也可继续勾选，将追加到当前队列（${activeVisibleCount} 个可见）`
                    : `选择当前可见的全部 ${activeVisibleCount} 个文件`}
                onClick={toggleAllVisibleFiles}
              >
                {allVisibleSelected ? <SquareCheckBig className="h-3.5 w-3.5" /> : someVisibleSelected ? <SquareMinus className="h-3.5 w-3.5" /> : <Square className="h-3.5 w-3.5" />}
                <span>{allVisibleSelected ? "取消全选" : "全选"}</span>
                {someVisibleSelected && <span className="ml-auto text-[10px] tabular-nums opacity-70">{activeSelectedCount}</span>}
              </Button>
              <Button
                className="h-9 justify-start px-3 text-xs"
                size="sm"
                variant="secondary"
                aria-expanded={allTreeNodesExpanded}
                disabled={activeTreeNodeIds.length === 0}
                title={allTreeNodesExpanded ? "收起当前分类的全部团队和项目" : "展开当前分类的全部团队和项目"}
                onClick={toggleAllTreeNodes}
              >
                {allTreeNodesExpanded ? <ChevronsUp className="h-3.5 w-3.5" /> : <ChevronsDown className="h-3.5 w-3.5" />}
                {allTreeNodesExpanded ? "全部收起" : "全部展开"}
              </Button>
            </div>
          </div>
          <div className="scrollbar-thumb-only flex-1 overflow-y-auto p-2">
            {tree.length === 0 ? (
              <div className="flex h-full min-h-52 flex-col items-center justify-center px-5 text-center">
                {activeCategoryLoading ? (
                  <LoaderCircle className="mb-3 h-7 w-7 animate-spin text-blue-500" />
                ) : (
                  <FileStack className="mb-3 h-7 w-7 text-subtle" />
                )}
                <p className="text-sm text-foreground">
                  {activeCategoryLoading ? activeLoadingTitle : "没有可显示的文件"}
                </p>
                <p className="mt-1 max-w-56 text-xs leading-5 text-muted-foreground">
                  {activeCategoryLoading
                    ? "这个来源完成后会立即展示，不需要等待其他来源。"
                    : treeCategory === "created-by-me"
                      ? "这里会保留团队、项目和文件的完整层级。可刷新后重试。"
                      : treeCategory === "shared-with-me"
                        ? (activeSpace?.kind === "personal"
                          ? "刷新列表后会显示最近访问中的直接共享文件。"
                          : "直接共享的文件归属「个人空间」，请在左上角切换空间查看。")
                        : hideDownloaded
                          ? "可能尚未拉取、加载中断，或当前空间下文件都已下载。可刷新列表，或关闭“隐藏已下载”。"
                          : "可能尚未拉取或加载中断。点下方按钮重新获取组织、团队与文件。"}
                </p>
                {!activeCategoryLoading && (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="mt-4"
                    disabled={inventoryLoading || busy === "inventory"}
                    onClick={onRefresh}
                  >
                    {inventoryLoading || busy === "inventory"
                      ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                      : <RefreshCw className="h-3.5 w-3.5" />}
                    {inventoryLoading || busy === "inventory" ? "刷新中" : "刷新列表"}
                  </Button>
                )}
              </div>
            ) : tree.map((team) => {
              const teamFiles = team.projects.flatMap((project) => project.files);
              const isPersonalSpace = team.projects.some((project) => project.source === "drafts");
              const isSharedSpace = team.projects.some((project) => project.source === "shared");
              const state = groupState(teamFiles);
              const isCollapsed = collapsed.has(`team-${team.id}`);
              const teamCachedAt = refreshedAtBySource[String(team.id)] || null;
              const teamLoading = !isPersonalSpace && !isSharedSpace && loadingTeamIdSet.has(String(team.id));
              const teamPending = !isPersonalSpace && !isSharedSpace && team.projects.length === 0 && !teamCachedAt && !teamLoading && teamStageLoading;
              return (
                <div key={team.id} className="mb-1">
                  <div className="group flex items-center gap-1 rounded-lg px-1.5 py-1.5 hover:bg-muted/70">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-muted-foreground"
                      onClick={() => toggleCollapsed(`team-${team.id}`)}
                    >
                      {isCollapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                    </Button>
                    <Checkbox aria-label={`选择团队 ${team.name}`} checked={state.checked} indeterminate={state.indeterminate} disabled={teamFiles.length === 0} onChange={() => toggleFiles(teamFiles)} />
                    {isPersonalSpace ? <UserRound className="h-3.5 w-3.5 shrink-0 text-blue-500" /> : isSharedSpace ? <Share2 className="h-3.5 w-3.5 shrink-0 text-pink-500" /> : <Building2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />}
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">{team.name}</span>
                    <span className="text-[10px] tabular-nums text-subtle" title={teamCachedAt ? inventoryUpdatedLabel(teamCachedAt) : teamLoading || teamPending ? "正在获取" : "尚未获取该团队"}>
                      {teamFiles.length > 0 ? teamFiles.length : teamLoading || teamPending ? "获取中" : teamCachedAt ? "已缓存" : "0"}
                    </span>
                  </div>
                  {!isCollapsed && <div className="ml-3 border-l border-border pl-2">{team.projects.length === 0 && (teamLoading || teamPending) ? <div className="flex items-center gap-2 px-3 py-2 text-[11px] text-muted-foreground"><LoaderCircle className="h-3 w-3 animate-spin" />正在获取该团队的项目与文件…</div> : team.projects.length === 0 ? <div className="px-3 py-2 text-[11px] text-muted-foreground">该团队暂无可显示文件{teamCachedAt ? ` · ${inventoryUpdatedLabel(teamCachedAt)}` : ""}</div> : team.projects.map((project) => {
                    const projectState = groupState(project.files);
                    const projectCollapsed = collapsed.has(`project-${project.id}`);
                    return <div key={project.id}>
                      <div className="group flex items-center gap-1 rounded-lg px-1 py-1.5 hover:bg-muted/70">
                        <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground" onClick={() => toggleCollapsed(`project-${project.id}`)}>{projectCollapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}</Button>
                        <Checkbox aria-label={`选择项目 ${project.name}`} checked={projectState.checked} indeterminate={projectState.indeterminate} onChange={() => toggleFiles(project.files)} />
                        <FolderKanban className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">{project.name}</span>
                        <span className="text-xs text-muted-foreground">{project.files.length}</span>
                      </div>
                      {!projectCollapsed && (
                        <div className="ml-5 border-l border-border pl-1.5">
                          {project.files.map((file) => {
                            const inActiveQueue = activeQueueKeys.has(file.key);
                            return (
                            <div
                              key={file.key}
                              role="button"
                              tabIndex={inActiveQueue ? -1 : 0}
                              aria-disabled={inActiveQueue || undefined}
                              onClick={() => {
                                if (inActiveQueue) return;
                                toggleFiles([file]);
                              }}
                              onKeyDown={(event) => {
                                if (inActiveQueue) return;
                                if (event.key === "Enter" || event.key === " ") {
                                  event.preventDefault();
                                  toggleFiles([file]);
                                }
                              }}
                              className={`group flex h-auto w-full items-center justify-start gap-2 rounded-lg px-2 py-2 text-left text-sm font-normal outline-none transition focus-visible:ring-2 focus-visible:ring-ring ${inActiveQueue ? "cursor-default opacity-70" : "cursor-pointer hover:bg-muted/70"} ${selected.has(file.key) ? "bg-blue-50 text-foreground dark:bg-blue-400/[0.12]" : "text-muted-foreground"}`}
                            >
                              <Checkbox className="pointer-events-none" checked={selected.has(file.key) || inActiveQueue} disabled={inActiveQueue} aria-label={`选择文件 ${file.name}`} tabIndex={-1} />
                              <ProductIcon editorType={file.editorType} size={14} />
                              <span className="min-w-0 flex-1 truncate text-[13px] leading-5">{file.name}</span>
                              {isDownloaded(file) && <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-400" />}
                            </div>
                            );
                          })}
                        </div>
                      )}
                    </div>;
                  })}</div>}
                </div>
              );
            })}
          </div>
          <div
            className="group absolute -right-2 top-0 z-20 hidden h-full w-4 touch-none cursor-col-resize items-center justify-center outline-none lg:flex"
            role="separator"
            aria-label="调整文件树宽度"
            aria-orientation="vertical"
            aria-valuemin={TREE_MIN_WIDTH}
            aria-valuemax={TREE_MAX_WIDTH}
            aria-valuenow={treeWidth}
            tabIndex={0}
            title="拖拽调整文件树宽度，双击恢复默认"
            onMouseDown={handleTreeResizeMouseDown}
            onKeyDown={handleTreeResizeKeyDown}
            onDoubleClick={() => setTreeWidth(TREE_DEFAULT_WIDTH)}
          >
            <span className="h-12 w-0.5 rounded-full bg-transparent transition group-hover:bg-foreground/35 group-focus-visible:bg-foreground/60" />
          </div>
        </aside>

        <section className="flex min-h-[480px] min-w-0 flex-col bg-background lg:min-h-0">
          <div className="border-b border-border">
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <ArrowDownToLine className="h-4 w-4" />下载到本地
              </div>
              <Button size="sm" variant="ghost" className="shrink-0" disabled={!config.downloadPath || busy === "open-folder"} onClick={onOpenFolder}>
                <FolderOpen className="h-4 w-4" />打开保存目录
              </Button>
            </div>
            <div className="flex flex-wrap items-end justify-between gap-3 border-t border-border/70 bg-muted/25 px-5 pt-1">
              <Tabs value={localView} onValueChange={(value) => setLocalView(value as typeof localView)}>
                <TabsList className="h-auto gap-0 rounded-none border-0 bg-transparent p-0" aria-label="本地下载状态">
                  <TabsTrigger value="selected" className="h-9 rounded-none border-b-2 border-transparent bg-transparent px-3 text-xs font-medium text-muted-foreground shadow-none hover:bg-transparent hover:text-foreground data-[state=active]:border-foreground data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none">
                    已选
                    <span className="ml-1 text-[10px] tabular-nums opacity-65">{downloadableSelectedFiles.length}</span>
                  </TabsTrigger>
                  <TabsTrigger value="queue" className="h-9 rounded-none border-b-2 border-transparent bg-transparent px-3 text-xs font-medium text-muted-foreground shadow-none hover:bg-transparent hover:text-foreground data-[state=active]:border-foreground data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none">
                    下载中
                    <span className="ml-1 text-[10px] tabular-nums opacity-65">{queueBoardEntries.length}</span>
                    {(jobRunning || job?.status === "paused") && (
                      <span className={`ml-1.5 h-1.5 w-1.5 rounded-full ${jobRunning ? "animate-pulse bg-amber-400" : "bg-slate-400"}`} />
                    )}
                  </TabsTrigger>
                  <TabsTrigger value="history" className="h-9 rounded-none border-b-2 border-transparent bg-transparent px-3 text-xs font-medium text-muted-foreground shadow-none hover:bg-transparent hover:text-foreground data-[state=active]:border-foreground data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none">
                    下载历史<span className="ml-1 text-[10px] tabular-nums opacity-65">{historyItems.length}</span>
                  </TabsTrigger>
                </TabsList>
              </Tabs>
              <p className="hidden pb-2 text-[11px] text-muted-foreground sm:block">
                {localView === "selected"
                  ? "左侧勾选后会出现在这里；开始下载后会清空，并转到「下载中」。"
                  : localView === "queue"
                    ? "当前任务的进度与状态。下载过程中仍可回「已选」继续勾选并追加。"
                    : "本机副本记录，并用于自动排除重复下载。"}
              </p>
            </div>
          </div>

          {localView === "selected" ? (
            <>
              <div className="flex-1 overflow-y-auto p-4 sm:p-5">
                {downloadableSelectedFiles.length === 0 ? (
                  activeCategoryLoading && activeVisibleCount === 0 ? (
                    <div className="flex h-full min-h-80 items-center justify-center px-4">
                      <Card className="w-full max-w-xl border-blue-200 bg-blue-50 p-6 dark:border-blue-400/20 dark:bg-blue-400/[0.06]">
                        <div className="flex items-start gap-4">
                          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-blue-100 text-blue-700 dark:bg-blue-400/10 dark:text-blue-200">
                            <LoaderCircle className="h-5 w-5 animate-spin" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <h3 className="text-base font-semibold text-foreground">{activeLoadingTitle}</h3>
                            <p className="mt-1 text-xs leading-5 text-muted-foreground">文件列表就绪后，从左侧勾选即可加入已选。</p>
                          </div>
                        </div>
                        <div className="mt-6"><Progress value={inventoryPercent} /></div>
                      </Card>
                    </div>
                  ) : activeVisibleCount === 0 ? (
                    <div className="flex h-full min-h-80 flex-col items-center justify-center px-4 text-center">
                      <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-lg border border-border bg-muted/60">
                        <FileStack className="h-6 w-6 text-blue-500" />
                      </div>
                      <h3 className="text-sm font-semibold text-foreground">
                        {projects.length === 0 ? "还没有文件列表" : "当前没有可显示的文件"}
                      </h3>
                      <p className="mt-2 max-w-sm text-xs leading-5 text-muted-foreground">
                        {projects.length === 0
                          ? "账号已连接，但尚未获取团队 / 草稿 / 共享文件。点击下方按钮自动刷新列表。"
                          : hideDownloaded
                            ? "可能被「隐藏已下载」滤掉，或当前空间下暂无文件。可刷新列表，或关闭左侧「隐藏已下载」。"
                            : "可能尚未拉取完整，或当前空间 / 分类下暂无文件。点击下方按钮重新获取。"}
                      </p>
                      <Button size="sm" className="mt-5" disabled={inventoryLoading || busy === "inventory"} onClick={onRefresh}>
                        {inventoryLoading || busy === "inventory"
                          ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                          : <RefreshCw className="h-3.5 w-3.5" />}
                        {inventoryLoading || busy === "inventory" ? "正在获取文件…" : "刷新列表，获取文件"}
                      </Button>
                    </div>
                  ) : (
                    <div className="flex h-full min-h-80 flex-col items-center justify-center text-center">
                      <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-lg border border-border bg-muted/60">
                        <SquareCheckBig className="h-6 w-6 text-blue-500" />
                      </div>
                      <h3 className="text-sm font-semibold text-foreground">还没有已选文件</h3>
                      <p className="mt-2 max-w-xs text-xs leading-5 text-muted-foreground">
                        在左侧勾选团队、项目或文件。点「开始下载」后，这里会清空，任务会出现在「下载中」。
                      </p>
                      {queueBoardEntries.length > 0 && (
                        <Button size="sm" variant="secondary" className="mt-5" onClick={() => setLocalView("queue")}>
                          查看下载中（{queueBoardEntries.length}）
                        </Button>
                      )}
                    </div>
                  )
                ) : (
                  <div className="mx-auto max-w-3xl space-y-2">
                    {downloadableSelectedFiles.map((file, index) => renderSelectedFileCard(file, index))}
                  </div>
                )}
              </div>
              <div className="border-t border-border bg-card/80 p-4 backdrop-blur">
                <div className="mx-auto flex max-w-4xl items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground">
                      {downloadableSelectedFiles.length
                        ? `已选 ${downloadableSelectedFiles.length} 个文件，待开始`
                        : queueActiveCount > 0
                          ? `下载中有 ${queueActiveCount} 个进行中；可继续勾选后追加`
                          : "等待选择文件"}
                    </p>
                    <p className="mt-0.5 truncate text-[11px] text-muted-foreground" title={config.downloadPath || undefined}>
                      {config.downloadPath
                        ? `保存到 ${displaySavedPath(config.downloadPath)}（按 分类 / 团队 / 项目）`
                        : "本机保存目录将在开始下载时自动创建"}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {config.downloadPath && (
                      <Button size="sm" variant="ghost" disabled={busy === "open-folder"} onClick={onOpenFolder}>
                        <FolderOpen className="h-3.5 w-3.5" />打开目录
                      </Button>
                    )}
                    {downloadableSelectedFiles.length > 0 && (
                      <Button size="sm" variant="ghost" onClick={clearSelected}>清空已选</Button>
                    )}
                    {downloadableSelectedFiles.length > 0 ? (
                      <Button size="lg" disabled={busy === "download"} onClick={() => void startSelectedDownload()}>
                        {busy === "download" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <ArrowDownToLine className="h-4 w-4" />}
                        {jobActive
                          ? `追加下载 ${downloadableSelectedFiles.length}`
                          : `开始下载 ${downloadableSelectedFiles.length}`}
                      </Button>
                    ) : (
                      <Button size="lg" disabled>
                        <ArrowDownToLine className="h-4 w-4" />开始下载
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            </>
          ) : localView === "queue" ? (
            <>
              <div className="flex-1 overflow-y-auto p-4 sm:p-5">
                {queueBoardEntries.length === 0 ? (
                  <div className="flex h-full min-h-80 flex-col items-center justify-center text-center">
                    <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-lg border border-border bg-muted/60">
                      <ArrowDownToLine className="h-6 w-6 text-blue-500" />
                    </div>
                    <h3 className="text-sm font-semibold text-foreground">当前没有下载任务</h3>
                    <p className="mt-2 max-w-xs text-xs leading-5 text-muted-foreground">
                      先到「已选」勾选文件并开始下载；进行中的进度会出现在这里。
                    </p>
                    <Button size="sm" variant="secondary" className="mt-5" onClick={() => setLocalView("selected")}>
                      去已选{downloadableSelectedFiles.length > 0 ? `（${downloadableSelectedFiles.length}）` : ""}
                    </Button>
                  </div>
                ) : (
                  <div className="mx-auto max-w-3xl space-y-2">
                    {queueBoardEntries.map((entry, index) => renderQueueFileCard(entry, index))}
                  </div>
                )}
              </div>
              {/* 下载中底栏：承接原顶部任务卡的状态/进度/操作，避免上下两处重复 */}
              <div className="border-t border-border bg-card/80 backdrop-blur">
                {job && queueBoardEntries.length > 0 && (
                  <div className="border-b border-border/70 px-4 pt-3">
                    <div className="mx-auto max-w-4xl">
                      <Progress value={job.progress} />
                    </div>
                  </div>
                )}
                <div className="p-4">
                  <div className="mx-auto flex max-w-4xl items-center justify-between gap-4">
                    <div className="min-w-0">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        {job ? (
                          <Badge variant={job.status === "running" ? "warning" : job.status === "paused" ? "neutral" : job.status === "completed" ? "success" : "neutral"}>
                            {jobStatusLabels[job.status]}
                          </Badge>
                        ) : null}
                        <p className="truncate text-sm font-medium text-foreground">
                          {job
                            ? `完成 ${job.counts.completed || 0}/${job.items.length || 0} · ${job.progress}%`
                            : "等待开始下载"}
                        </p>
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-muted-foreground" title={config.downloadPath || undefined}>
                        {job && (job.elapsedMs || 0) > 0 ? (
                          <>
                            <span className="tabular-nums" title="从任务开始到现在的墙钟总耗时">
                              {job.status === "running" || job.status === "paused" ? "已用时" : "总耗时"} {formatElapsed(job.elapsedMs || 0)}
                            </span>
                            {job.status === "running" && (
                              <span className="tabular-nums"> · 预计剩余 {formatDuration(job.estimatedRemainingMs)}</span>
                            )}
                            <span> · </span>
                          </>
                        ) : null}
                        {downloadableSelectedFiles.length > 0
                          ? `已选还有 ${downloadableSelectedFiles.length} 个可追加`
                          : config.downloadPath
                            ? `保存到 ${displaySavedPath(config.downloadPath)}（按 分类 / 团队 / 项目）`
                            : "本机保存目录将在开始下载时自动创建"}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                      {config.downloadPath && (
                        <Button size="sm" variant="ghost" disabled={busy === "open-folder"} onClick={onOpenFolder}>
                          <FolderOpen className="h-3.5 w-3.5" />打开目录
                        </Button>
                      )}
                      {job && queueBoardEntries.length > 0 && (
                        <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-400/10 hover:text-rose-600" disabled={busy === "clear-all"} onClick={onClearAll}>
                          <Trash2 className="h-3.5 w-3.5" />清除任务
                        </Button>
                      )}
                      {!jobActive && (job?.counts.failed || 0) > 0 && (
                        <Button size="sm" variant="secondary" disabled={busy === "retry"} onClick={onRetry}>
                          <RefreshCw className="h-3.5 w-3.5" />重试失败
                        </Button>
                      )}
                      {downloadableSelectedFiles.length > 0 ? (
                        <Button size="lg" disabled={busy === "download"} onClick={() => void startSelectedDownload()}>
                          {busy === "download" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <ArrowDownToLine className="h-4 w-4" />}
                          追加下载 {downloadableSelectedFiles.length}
                        </Button>
                      ) : jobActive ? (
                        jobRunning ? (
                          <Button size="lg" variant="secondary" disabled={busy === "pause-all"} onClick={onPauseAll}>
                            <Pause className="h-4 w-4" />全部暂停
                          </Button>
                        ) : (
                          <Button size="lg" disabled={busy === "resume-all"} onClick={onResumeAll}>
                            <Play className="h-4 w-4" />全部继续
                          </Button>
                        )
                      ) : (
                        <Button size="lg" variant="secondary" onClick={() => setLocalView("selected")}>
                          去已选文件
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="scrollbar-thumb-only flex-1 overflow-y-auto p-4 sm:p-5">
              <div className="mx-auto max-w-4xl">
                <div className="mb-3 flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3 text-xs">
                  <span className="text-foreground">共 {historyItems.length} 个本地副本</span>
                  <Badge variant="success">自动排除重复下载</Badge>
                </div>
                {historyItems.length === 0 ? (
                  <div className="flex min-h-64 flex-col items-center justify-center px-6 text-center">
                    <History className="mb-3 h-8 w-8 text-subtle" />
                    <p className="text-sm text-foreground">暂无下载历史</p>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">成功保存到本机的副本会显示在这里。</p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {historyItems.map((item) => {
                      const size = formatBytes(item.bytes);
                      return (
                        <div key={item.key} className="rounded-lg border border-border bg-card p-4 transition hover:bg-muted/45">
                          <div className="flex items-start gap-3">
                            <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/60">
                              <ProductIcon editorType={item.editorType} size={19} />
                              <CheckCircle2 className="absolute -bottom-1 -right-1 h-3.5 w-3.5 rounded-full bg-card text-emerald-300" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-start justify-between gap-2">
                                <p className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground" title={item.name}>{item.name}</p>
                                {size && <span className="shrink-0 text-[10px] text-muted-foreground">{size}</span>}
                              </div>
                              <p className="mt-1 truncate text-[11px] text-muted-foreground">
                                {migrationCategoryLabel(item.migrationCategory)} · {item.projectName || `项目 ${item.projectId}`} · {item.downloadedAt ? formatDate(item.downloadedAt) : "已在本机"}
                              </p>
                              <p className="mt-1 truncate text-[10px] text-subtle" title={item.savedPath}>{displaySavedPath(item.savedPath, config.downloadPath)}</p>
                            </div>
                            <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0" disabled={!item.savedPath || busy === "reveal-file"} onClick={() => onRevealFile(item.savedPath)} aria-label={`在 Finder 中显示 ${item.name}`} title="在 Finder 中显示">
                              <FolderOpen className="h-4 w-4" />
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
