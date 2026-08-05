/**
 * [INPUT]: 依赖 lib/api 的网页登录—Token 自动配对门禁、组织/空间发现、渐进式多来源清单、本机 remembered-account、SetupPage、BootstrapLoadingPage 与 WorkspacePage
 * [OUTPUT]: 对外提供连接设置 → 中间加载页 → 工作台；账号配对后只按当前空间懒加载清单并缓存分源时间戳；准备失败时保留真实失败步骤；Chrome 登录成功后记忆账号
 * [POS]: src 的业务编排根，核对本机身份后协调空间目录、按空间抓取的清单缓存与本地下载
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import { useEffect, useRef, useState } from "react";
import { CheckCircle2, CircleAlert, X } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { BootstrapLoadingPage } from "@/components/BootstrapLoadingPage";
import { SetupPage } from "@/components/SetupPage";
import { WorkspacePage } from "@/components/WorkspacePage";
import { api } from "@/lib/api";
import { inventoryUpdatedLabel, isSpaceInventoryFresh, oldestSourceStamp } from "@/lib/inventory-policy";
import {
  clearRememberedChromeAccount,
  readRememberedChromeAccount,
  writeRememberedChromeAccount,
  type RememberedChromeAccount,
} from "@/lib/remembered-account";
import type { AccessStatus, AppConfig, AuthStatus, BootstrapProgress, CreatorIndexProgress, DownloadHistoryEntry, DownloadJob, FigmaFile, FigmaOrg, FigmaProject, FigmaSpace, FigmaTeam, InventoryLoadOptions, InventoryProgress, InventoryResult, InventoryWarning, WorkspaceCatalog } from "@/lib/types";

/** 成功短显、警告/错误稍长；用户也可手动关掉。 */
const NOTICE_TTL_MS = {
  success: 4200,
  warning: 8000,
  error: 10000,
} as const;

const emptyConfig: AppConfig = { teamId: "", teamIds: [], downloadPath: "", waitTimeout: 15000, tokenConfigured: false, authCookieConfigured: false, setupCompletedAt: null };
const emptyAuth: AuthStatus = { status: "disconnected", message: "尚未连接 Figma（使用系统 Google Chrome）" };
const emptyCreatorIndex: CreatorIndexProgress = { status: "idle", totalFiles: 0, completedFiles: 0, failedFiles: 0, rateLimited: false, message: "尚未开始识别文件创建者", ownFileKeys: [] };
const emptyBootstrap: BootstrapProgress = { status: "idle", step: "idle", title: "", detail: "", percent: 0, error: null };

const ACTIVE_SPACE_STORAGE_KEY = "figma-export-local.activeSpaceId";

// 个人草稿与直接共享是账号级来源，不属于任何团队；给它们一个一等空间，
// 团队/组织空间下才能干净地只显示本空间文件，不发生口径混淆。
const PERSONAL_SPACE: FigmaSpace = { id: "personal", name: "个人空间", kind: "personal", badge: "个人", orgId: "", teamIds: [] };

function spacesFromCatalog(catalog: WorkspaceCatalog): FigmaSpace[] {
  if (catalog.spaces?.length) return [...catalog.spaces, PERSONAL_SPACE];
  // 旧缓存只有 teams 时，前端兜底生成下拉项。
  const teamSpaces = (catalog.teams || []).map((team) => ({
    id: `team:${team.id}`,
    name: team.name,
    kind: "team" as const,
    badge: team.orgId ? "Org" : "Free",
    orgId: team.orgId || "",
    teamIds: [team.id],
  }));
  return teamSpaces.length ? [...teamSpaces, PERSONAL_SPACE] : [];
}

/** 默认空间：上次选择 > Org > 名称更“像工作区”的团队 > 第一项。 */
function pickDefaultSpaceId(spaces: FigmaSpace[], preferredId = ""): string {
  if (!spaces.length) return "";
  if (preferredId && spaces.some((space) => space.id === preferredId)) return preferredId;
  try {
    const remembered = window.localStorage.getItem(ACTIVE_SPACE_STORAGE_KEY) || "";
    if (remembered && spaces.some((space) => space.id === remembered)) return remembered;
  } catch {
    // localStorage 不可用时忽略
  }
  const org = spaces.find((space) => space.kind === "org");
  if (org) return org.id;
  // 跳过明显的自动化空壳团队名，落到更像真实工作区的项。
  const human = spaces.find((space) => !/^FT-(auto|镜像)/i.test(space.name || ""));
  return (human || spaces[0]).id;
}

function identitiesMatch(left: AccessStatus["identity"], right: AuthStatus["identity"]) {
  if (!left || !right) return false;
  if (left.id && right.id) return String(left.id) === String(right.id);
  return Boolean(left.email && right.email && left.email.toLowerCase() === right.email.toLowerCase());
}

/**
 * 抓取范围 = 当前空间已匹配到的源，不是全账号。
 * - kind=team：匹配 1 个 teamId，选中即抓
 * - kind=org：匹配该 Org 下的子团队列表，选中空间后自动抓这些团队（不必再点展开）
 * - kind=personal：草稿 + 与我共享
 * 绝不在未选中时扫其它空间/其它 Org。
 */
function personalInventoryOptions(spaceId = "personal"): InventoryLoadOptions {
  return {
    spaceId,
    teamIds: [],
    includeDrafts: true,
    includeShared: true,
  };
}

function matchedTeamIds(space: FigmaSpace | null | undefined) {
  if (!space || space.kind === "personal") return [] as string[];
  return [...new Set((space.teamIds || []).map(String).filter(Boolean))];
}

function teamsInventoryOptions(teamIds: string[], spaceId = ""): InventoryLoadOptions {
  return {
    spaceId,
    teamIds: [...new Set((teamIds || []).map(String).filter(Boolean))],
    includeDrafts: false,
    includeShared: false,
  };
}

/** 缺时间戳或已过期的团队需要抓；force 时重抓全部匹配团队。 */
function teamsNeedingFetch(
  teamIds: string[],
  sourceMap: Record<string, string>,
  { force = false } = {},
) {
  if (force) return [...teamIds];
  return teamIds.filter((id) => !isSpaceInventoryFresh([id], sourceMap));
}

export function App() {
  const [view, setView] = useState<"setup" | "bootstrap" | "workspace">("setup");
  const [accessStatus, setAccessStatus] = useState<AccessStatus>({ status: "checking", reason: "正在验证本机保存的 Figma 身份", identity: null });
  const [config, setConfig] = useState<AppConfig>(emptyConfig);
  const [token, setToken] = useState("");
  const [authCookie, setAuthCookie] = useState("");
  const [auth, setAuth] = useState<AuthStatus>(emptyAuth);
  const [teams, setTeams] = useState<FigmaTeam[]>([]);
  const [orgs, setOrgs] = useState<FigmaOrg[]>([]);
  const [spaces, setSpaces] = useState<FigmaSpace[]>([]);
  const [activeSpaceId, setActiveSpaceId] = useState<string>("");
  const [projects, setProjects] = useState<FigmaProject[]>([]);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string | null>(null);
  const [refreshedAtBySource, setRefreshedAtBySource] = useState<Record<string, string>>({});
  const [inventoryWarnings, setInventoryWarnings] = useState<InventoryWarning[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [job, setJob] = useState<DownloadJob | null>(null);
  const [downloadHistory, setDownloadHistory] = useState<DownloadHistoryEntry[]>([]);
  const [inventoryProgress, setInventoryProgress] = useState<InventoryProgress | null>(null);
  const [creatorIndex, setCreatorIndex] = useState<CreatorIndexProgress>(emptyCreatorIndex);
  const [bootstrap, setBootstrap] = useState<BootstrapProgress>(emptyBootstrap);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "error" | "success" | "warning"; text: string } | null>(null);
  const [rememberedAccount, setRememberedAccount] = useState<RememberedChromeAccount | null>(() => readRememberedChromeAccount());
  const inventoryLoadToken = useRef(0);
  const activeSpaceIdRef = useRef(activeSpaceId);
  const spacesRef = useRef(spaces);
  const refreshedAtBySourceRef = useRef(refreshedAtBySource);
  const projectsRef = useRef(projects);

  useEffect(() => { activeSpaceIdRef.current = activeSpaceId; }, [activeSpaceId]);
  useEffect(() => { spacesRef.current = spaces; }, [spaces]);
  useEffect(() => { refreshedAtBySourceRef.current = refreshedAtBySource; }, [refreshedAtBySource]);
  useEffect(() => { projectsRef.current = projects; }, [projects]);
  const hydratedIdentityId = useRef<string | null>(null);

  function rememberChromeAccount(identity: AuthStatus["identity"] | AccessStatus["identity"] | null | undefined) {
    if (!identity) return;
    writeRememberedChromeAccount(identity);
    setRememberedAccount(readRememberedChromeAccount());
  }

  function forgetChromeAccount() {
    clearRememberedChromeAccount();
    setRememberedAccount(null);
  }

  function applyWorkspaceCatalog(catalog: WorkspaceCatalog) {
    const nextSpaces = spacesFromCatalog(catalog);
    setOrgs(catalog.orgs || []);
    setTeams(catalog.teams || []);
    setSpaces(nextSpaces);
    setActiveSpaceId((current) => pickDefaultSpaceId(nextSpaces, current));
    return nextSpaces;
  }

  function stampForCurrentView(spaceId: string, sourceMap = refreshedAtBySourceRef.current) {
    const space = spacesRef.current.find((item) => item.id === spaceId) || null;
    if (!space) {
      setLastRefreshedAt(null);
      return;
    }
    if (space.kind === "personal") {
      setLastRefreshedAt(oldestSourceStamp(["personal-space", "shared-space"], sourceMap));
      return;
    }
    if (space.kind === "team") {
      const teamId = String(space.teamIds?.[0] || "");
      setLastRefreshedAt(teamId ? sourceMap[teamId] || null : null);
      return;
    }
    // Org：显示「已缓存子团队里最新一次」；没有则尚未拉取。
    const childIds = (space.teamIds || []).map(String).filter((id) => sourceMap[id]);
    if (!childIds.length) {
      setLastRefreshedAt(null);
      return;
    }
    let latest: string | null = null;
    let latestMs = -1;
    for (const id of childIds) {
      const ms = new Date(sourceMap[id]).getTime();
      if (Number.isFinite(ms) && ms > latestMs) {
        latestMs = ms;
        latest = sourceMap[id];
      }
    }
    setLastRefreshedAt(latest);
  }

  function ensurePersonalInventory({ force = false, quiet = false } = {}) {
    const sourceIds = ["personal-space", "shared-space"];
    const fresh = isSpaceInventoryFresh(sourceIds, refreshedAtBySourceRef.current);
    if (!force && fresh) {
      stampForCurrentView("personal");
      return;
    }
    beginInventoryLoading(0);
    void loadInventoryForOptions(personalInventoryOptions("personal"), {
      successText: quiet ? undefined : "个人草稿与共享文件列表已更新",
    });
  }

  /**
   * 空间一旦匹配/选中，就抓该空间下已匹配的源：
   * team=1 个团队；org=该组织下全部子团队；personal=草稿+共享。
   * 只补缺/过期源，不扫其它未选中空间。
   */
  function ensureViewInventory(spaceId: string, { force = false, quiet = false } = {}) {
    const space = spacesRef.current.find((item) => item.id === spaceId) || null;
    if (!space) return;
    if (space.kind === "personal") {
      ensurePersonalInventory({ force, quiet });
      return;
    }

    const allMatched = matchedTeamIds(space);
    if (allMatched.length === 0) {
      stampForCurrentView(spaceId);
      setNotice({
        tone: "warning",
        text: `「${space.name}」下还没有匹配到团队，请先刷新组织列表`,
      });
      return;
    }

    const needed = teamsNeedingFetch(allMatched, refreshedAtBySourceRef.current, { force });
    if (needed.length === 0) {
      stampForCurrentView(spaceId);
      return;
    }

    beginInventoryLoading(needed.length);
    const label = space.kind === "org"
      ? (needed.length === allMatched.length
        ? `正在获取「${space.name}」下 ${needed.length} 个团队`
        : `正在补齐「${space.name}」下 ${needed.length}/${allMatched.length} 个团队`)
      : `正在获取「${space.name}」`;
    void loadInventoryForOptions(teamsInventoryOptions(needed, spaceId), {
      successText: quiet
        ? undefined
        : space.kind === "org"
          ? `「${space.name}」已更新 ${needed.length} 个团队`
          : `「${space.name}」文件列表已更新`,
    });
    if (!quiet) {
      // loadInventoryForOptions 成功后再 toast；此处仅在 quiet 路径用 progress 文案。
    } else if (space.kind === "org" && needed.length > 1) {
      setNotice({ tone: "success", text: label });
    }
  }

  function handleActiveSpaceChange(spaceId: string) {
    setActiveSpaceId(spaceId);
    activeSpaceIdRef.current = spaceId;
    try {
      window.localStorage.setItem(ACTIVE_SPACE_STORAGE_KEY, spaceId);
    } catch {
      // ignore quota / private mode
    }
    setSelected(new Set());
    stampForCurrentView(spaceId);
    // 匹配到哪个空间，就获取哪个空间下的团队——不必再点展开。
    if (credentialsPaired) ensureViewInventory(spaceId, { quiet: true });
  }

  useEffect(() => {
    Promise.all([api.getAccessStatus(), api.getConfig(), api.getAuthStatus()])
      .then(([nextAccessStatus, nextConfig, nextAuth]) => {
        setAccessStatus(nextAccessStatus);
        setConfig(nextConfig);
        setAuth(nextAuth);
        if (!identitiesMatch(nextAccessStatus.identity, nextAuth.identity)) {
          setView("setup");
          const reason = nextAccessStatus.status !== "unlocked"
            ? nextAccessStatus.reason
            : nextAuth.status === "connected" && nextAuth.identity
              ? "网页登录账号与 Token 账号不一致"
              : nextAuth.message;
          setNotice({ tone: "warning", text: reason });
        }
      })
      .catch((error) => setNotice({ tone: "error", text: error.message }));
  }, []);

  useEffect(() => {
    const timer = window.setInterval(async () => {
      try {
        const [nextAccess, nextAuth] = await Promise.all([api.getAccessStatus(), api.getAuthStatus()]);
        setAccessStatus(nextAccess);
        setAuth(nextAuth);
      } catch {
        // 自动复验失败保留当前可见状态，下一轮继续。
      }
    }, 1500);
    return () => window.clearInterval(timer);
  }, []);

  // 登录成功后把账号记到浏览器 localStorage，断开会话后仍可提示「继续已存 / 添加新账号」。
  useEffect(() => {
    if (auth.status === "connected" && auth.identity) {
      rememberChromeAccount(auth.identity);
    }
  }, [auth.status, auth.identity?.id, auth.identity?.handle, auth.identity?.email]);

  const credentialsPaired = accessStatus.status === "unlocked"
    && auth.status === "connected"
    && identitiesMatch(accessStatus.identity, auth.identity);

  useEffect(() => {
    if (!credentialsPaired || !accessStatus.identity || hydratedIdentityId.current === accessStatus.identity.id) return;
    hydratedIdentityId.current = accessStatus.identity.id;
    setBusy("account-restore");
    Promise.all([api.getJob(), api.getDownloadHistory(), api.getCreatorIndex(), api.getCachedWorkspaces().catch(() => ({ orgs: [], teams: [], spaces: [] } as WorkspaceCatalog)), api.getCachedInventory()])
      .then(async ([nextJob, nextHistory, nextCreatorIndex, cachedWorkspaces, cachedInventory]) => {
        let catalog = cachedWorkspaces;
        if (!(catalog.teams?.length || catalog.spaces?.length)) {
          catalog = await api.discoverWorkspaces();
        }
        const nextSpaces = applyWorkspaceCatalog(catalog);
        setJob(nextJob);
        setDownloadHistory(nextHistory);
        setCreatorIndex(nextCreatorIndex);
        setProjects(cachedInventory.projects || []);
        projectsRef.current = cachedInventory.projects || [];
        setInventoryWarnings(cachedInventory.warnings || []);
        const sourceMap = cachedInventory.refreshedAtBySource || {};
        setRefreshedAtBySource(sourceMap);
        refreshedAtBySourceRef.current = sourceMap;
        // 只把「发现到的全部团队」记入配置供兼容；真正抓取永远按当前空间。
        setConfig(await api.saveConfig({
          teamIds: (catalog.teams || []).map((team) => team.id),
          setupCompletedAt: new Date().toISOString(),
        }));
        if (nextJob?.status === "running") setSelected(new Set(nextJob.items.map((item) => item.key)));

        const spaceId = activeSpaceIdRef.current || pickDefaultSpaceId(nextSpaces);
        if (spaceId) {
          setActiveSpaceId(spaceId);
          activeSpaceIdRef.current = spaceId;
        }
        const activeSpace = nextSpaces.find((space) => space.id === spaceId) || nextSpaces[0] || null;
        stampForCurrentView(spaceId, sourceMap);

        // 配对成功后的默认路径：直接进工作台，不必再点「进入工作台」。
        if (nextSpaces.length > 0 || (catalog.teams || []).length > 0) {
          setView("workspace");
        }

        if (activeSpace) {
          const needsFetch = activeSpace.kind === "personal"
            ? !isSpaceInventoryFresh(["personal-space", "shared-space"], sourceMap)
            : teamsNeedingFetch(matchedTeamIds(activeSpace), sourceMap).length > 0;
          if (needsFetch) {
            ensureViewInventory(activeSpace.id, { quiet: true });
            const matchedCount = matchedTeamIds(activeSpace).length;
            setNotice({
              tone: "success",
              text: activeSpace.kind === "personal"
                ? `${accessStatus.identity?.handle || "Figma 账号"} 已自动配对 · 正在获取个人草稿与共享`
                : activeSpace.kind === "org"
                  ? `${accessStatus.identity?.handle || "Figma 账号"} 已自动配对 · 正在获取「${activeSpace.name}」下 ${matchedCount} 个团队`
                  : `${accessStatus.identity?.handle || "Figma 账号"} 已自动配对 · 正在获取「${activeSpace.name}」`,
            });
            return;
          }
        }

        setNotice({
          tone: "success",
          text: nextSpaces.length
            ? `${accessStatus.identity?.handle || "Figma 账号"} 已自动配对 · ${nextSpaces.length} 个空间（已复用缓存）`
            : `${accessStatus.identity?.handle || "Figma 账号"} 的登录与 Token 已自动配对`,
        });
      })
      .catch((error) => {
        hydratedIdentityId.current = null;
        setNotice({ tone: "error", text: error instanceof Error ? error.message : "账号自动恢复失败" });
      })
      .finally(() => setBusy(null));
  }, [credentialsPaired, accessStatus.identity?.id]);

  useEffect(() => {
    if (!credentialsPaired) return undefined;
    const timer = window.setInterval(async () => {
      try {
        const [nextJob, nextProgress, nextCreatorIndex] = await Promise.all([api.getJob(), api.getInventoryProgress(), api.getCreatorIndex()]);
        setJob(nextJob);
        setInventoryProgress(nextProgress);
        setCreatorIndex(nextCreatorIndex);
        if (nextProgress.status === "loading") {
          applyInventory(await api.getCachedInventory(), { announceWarnings: false, updateRefreshTime: false });
        }
      } catch {
        // 轮询失败不覆盖用户当前操作反馈。
      }
    }, 1500);
    return () => window.clearInterval(timer);
  }, [credentialsPaired]);

  useEffect(() => {
    if (!credentialsPaired) return;
    api.getDownloadHistory().then(setDownloadHistory).catch(() => {
      // 历史读取失败不影响当前下载队列，下一次成功完成时会自动重试。
    });
  }, [credentialsPaired, job?.counts.completed]);

  // 全局 toast 必须自动消失；成功尤其不能常驻挡导航。
  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_TTL_MS[notice.tone]);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!job || job.status === "running") return;
    const completedKeys = new Set(job.items.filter((item) => item.status === "completed").map((item) => item.key));
    if (completedKeys.size === 0) return;
    setSelected((current) => {
      const next = new Set([...current].filter((key) => !completedKeys.has(key)));
      return next.size === current.size ? current : next;
    });
  }, [job?.id, job?.status, job?.counts.completed]);

  const inventoryLoading = busy === "inventory" || inventoryProgress?.status === "loading";
  // 本机下载路径有服务端默认值，不作为进入工作台的门禁。
  const canOpenWorkspace = (spaces.length > 0 || teams.length > 0)
    && credentialsPaired
    && (Boolean(config.setupCompletedAt) || config.tokenConfigured);

  async function perform(key: string, action: () => Promise<void>) {
    setBusy(key);
    setNotice(null);
    try {
      await action();
      return true;
    } catch (error) {
      setNotice({ tone: "error", text: error instanceof Error ? error.message : "操作失败" });
      return false;
    } finally {
      setBusy(null);
    }
  }

  function applyInventory(result: InventoryResult, { announceWarnings = true, updateRefreshTime = true } = {}) {
    setProjects(result.projects);
    projectsRef.current = result.projects;
    setInventoryWarnings(result.warnings);
    const nextSourceMap = result.refreshedAtBySource || {};
    setRefreshedAtBySource(nextSourceMap);
    refreshedAtBySourceRef.current = nextSourceMap;
    const availableKeys = new Set(result.projects.flatMap((project) => project.files.map((file) => file.key)));
    setSelected((current) => new Set([...current].filter((key) => availableKeys.has(key))));
    if (updateRefreshTime) stampForCurrentView(activeSpaceIdRef.current, nextSourceMap);
    if (announceWarnings && result.warnings.length) {
      setNotice({ tone: "warning", text: `已载入 ${result.projects.length} 个项目；另有 ${result.warnings.length} 个项目无权读取` });
    }
  }

  function beginInventoryLoading(totalTeams: number) {
    setInventoryProgress({
      status: "loading",
      stage: totalTeams > 0 ? "teams" : "drafts",
      totalTeams,
      completedTeams: 0,
      completedTeamIds: [],
      projectCount: projectsRef.current.length,
      fileCount: projectsRef.current.flatMap((project) => project.files).length,
      startedAt: new Date().toISOString(),
      teamsComplete: totalTeams === 0,
      draftsComplete: false,
      sharedComplete: false,
    });
  }

  async function loadInventoryForOptions(options: InventoryLoadOptions, { successText }: { successText?: string } = {}) {
    const token = ++inventoryLoadToken.current;
    try {
      const result = await api.loadInventory(options);
      if (token !== inventoryLoadToken.current) return result;
      applyInventory(result);
      setInventoryProgress((current) => current ? {
        ...current,
        status: "done",
        stage: "done",
        completedTeams: current.totalTeams,
        teamsComplete: true,
        draftsComplete: true,
        sharedComplete: true,
      } : current);
      if (successText) setNotice({ tone: "success", text: successText });
      return result;
    } catch (error) {
      if (token === inventoryLoadToken.current) {
        setInventoryProgress((current) => current ? { ...current, status: "idle" } : current);
        setNotice({ tone: "error", text: error instanceof Error ? error.message : "文件清单获取失败" });
      }
      throw error;
    }
  }

  function loadInventoryAfterEntry(spaceId = activeSpaceIdRef.current) {
    const space = spacesRef.current.find((item) => item.id === spaceId)
      || spacesRef.current.find((item) => item.kind === "team")
      || spacesRef.current.find((item) => item.kind === "org")
      || spacesRef.current[0]
      || null;
    if (!space) {
      setNotice({ tone: "warning", text: "尚未发现可访问空间，请先刷新组织列表" });
      return;
    }
    if (!activeSpaceIdRef.current) {
      setActiveSpaceId(space.id);
      activeSpaceIdRef.current = space.id;
    }
    // 首次进入：匹配到哪个空间，就抓该空间下已匹配的团队/个人源。
    ensureViewInventory(space.id, { quiet: false });
  }

  async function verifyAndEnterWorkspace() {
    const credentialsChanged = Boolean(token.trim() || authCookie.trim());
    setView("bootstrap");
    setBootstrap({
      status: "running",
      step: "verify",
      title: "正在验证账号",
      detail: "核对网页登录与 Access Token 是否属于同一 Figma 用户",
      percent: 12,
      error: null,
    });

    try {
      let nextConfig = await api.saveConfig({ ...config, accessToken: token });
      setToken("");

      let nextAuth = auth;
      // 先校验 Token，拿到 userId，再写多账号 Cookie 时才能钉对 fuid（否则常默认 Lexin）。
      const identity = await api.verifyAccessToken(true);
      setAccessStatus({ status: "unlocked", reason: "身份验证通过", identity });

      const cookieInput = authCookie.trim();
      if (cookieInput || (nextAuth.status !== "connected" && nextConfig.authCookieConfigured)) {
        nextAuth = await api.loginWithCookie(cookieInput, identity.id);
        setAuthCookie("");
        setAuth(nextAuth);
      }
      if (nextAuth.status !== "connected") throw new Error("请先在专用 Chrome 中完成 Figma 登录，或填写有效的 Auth Cookie");
      if (!identitiesMatch(identity, nextAuth.identity)) {
        throw new Error(`网页登录账号 ${nextAuth.identity?.handle || "未知"} 与 Token 账号 ${identity.handle} 不一致。若 Cookie 是多账号 JSON，请确认其中包含 Token 对应用户 ${identity.id}。`);
      }

      setBootstrap({
        status: "running",
        step: "spaces",
        title: "正在发现组织与团队空间",
        detail: "读取 Figma 左上角的组织 / 团队列表，供工作台切换",
        percent: 38,
        error: null,
      });

      let catalog: WorkspaceCatalog = { orgs, teams, spaces };
      if (credentialsChanged || spaces.length === 0 || teams.length === 0) {
        catalog = await api.discoverWorkspaces();
      }
      const nextSpaces = applyWorkspaceCatalog(catalog);
      if (nextSpaces.length === 0) throw new Error("账号验证成功，但没有发现可访问的组织或团队空间");

      nextConfig = await api.saveConfig({
        teamIds: (catalog.teams || []).map((team) => team.id),
        setupCompletedAt: new Date().toISOString(),
      });
      setConfig(nextConfig);

      const spaceId = activeSpaceIdRef.current || pickDefaultSpaceId(nextSpaces);
      setActiveSpaceId(spaceId);
      activeSpaceIdRef.current = spaceId;
      const activeSpace = nextSpaces.find((space) => space.id === spaceId) || nextSpaces[0];
      const matchedIds = matchedTeamIds(activeSpace);
      let canReuseInventory = false;
      let activeStamp: string | null = null;
      if (activeSpace.kind === "personal") {
        const sourceIds = ["personal-space", "shared-space"];
        canReuseInventory = !credentialsChanged && isSpaceInventoryFresh(sourceIds, refreshedAtBySourceRef.current);
        activeStamp = oldestSourceStamp(sourceIds, refreshedAtBySourceRef.current);
      } else {
        canReuseInventory = !credentialsChanged
          && matchedIds.length > 0
          && teamsNeedingFetch(matchedIds, refreshedAtBySourceRef.current).length === 0;
        activeStamp = matchedIds.length ? oldestSourceStamp(matchedIds, refreshedAtBySourceRef.current) : null;
      }

      if (canReuseInventory && activeStamp) {
        stampForCurrentView(spaceId, refreshedAtBySourceRef.current);
        setBootstrap({
          status: "done",
          step: "done",
          title: "工作台已就绪",
          detail: `已复用「${activeSpace.name}」清单（${inventoryUpdatedLabel(activeStamp)}）· 共 ${nextSpaces.length} 个空间可切换`,
          percent: 100,
          error: null,
        });
        setView("workspace");
        setNotice({
          tone: "success",
          text: `${identity.handle} 已验证，已载入本机清单；需要更新时请点击“刷新列表”`,
        });
        return;
      }

      const fetchCount = activeSpace.kind === "personal" ? 0 : teamsNeedingFetch(matchedIds, refreshedAtBySourceRef.current).length || matchedIds.length;
      setBootstrap({
        status: "running",
        step: "files",
        title: activeSpace.kind === "org" ? "正在拉取组织内团队文件" : "正在拉取当前空间文件",
        detail: activeSpace.kind === "org"
          ? `获取「${activeSpace.name}」下已匹配的 ${matchedIds.length} 个团队（不扫其它空间）`
          : `先获取「${activeSpace.name}」，其它空间等切换时再加载`,
        percent: 68,
        error: null,
      });
      // 先进入工作台骨架，后台抓取当前空间已匹配的源。
      setView("workspace");
      setBootstrap({
        status: "done",
        step: "done",
        title: "工作台已打开",
        detail: activeSpace.kind === "org"
          ? `正在获取「${activeSpace.name}」下 ${fetchCount || matchedIds.length} 个团队`
          : `组织/空间已就绪，正在获取「${activeSpace.name}」`,
        percent: 100,
        error: null,
      });
      setNotice({
        tone: "success",
        text: activeSpace.kind === "org"
          ? `${identity.handle} 已验证 · 正在获取「${activeSpace.name}」下 ${matchedIds.length} 个团队`
          : `${identity.handle} 已验证 · 正在获取「${activeSpace.name}」`,
      });
      loadInventoryAfterEntry(activeSpace.id);
    } catch (error) {
      setInventoryProgress((current) => current ? { ...current, status: "idle" } : current);
      const message = error instanceof Error ? error.message : "进入工作台失败";
      setBootstrap((current) => ({
        status: "error",
        step: ["verify", "spaces", "files"].includes(current.step) ? current.step : "verify",
        title: "准备工作台失败",
        detail: message,
        percent: 100,
        error: message,
      }));
      throw error;
    }
  }

  async function validateTokenInput() {
    if (!token.trim()) return;
    // 校验成功后保留输入，便于眼睛查看与二次编辑；进入工作台时再清空。
    const nextConfig = await api.saveConfig({ accessToken: token });
    setConfig(nextConfig);
    const identity = await api.verifyAccessToken();
    setAccessStatus({ status: "unlocked", reason: "身份验证通过", identity });
    setNotice({ tone: "success", text: `${identity.handle} 的 Token 有效，正在与网页登录账号配对` });
  }

  async function refreshInventory() {
    // 刷新：更新组织/团队目录；文件只重抓当前空间已匹配的源（Org=其下全部子团队，不扫其它空间）。
    const catalog = await api.discoverWorkspaces();
    const nextSpaces = applyWorkspaceCatalog(catalog);
    if (nextSpaces.length === 0) throw new Error("没有发现可访问的组织或团队空间");
    setConfig(await api.saveConfig({ teamIds: (catalog.teams || []).map((team) => team.id) }));
    const spaceId = activeSpaceIdRef.current && nextSpaces.some((space) => space.id === activeSpaceIdRef.current)
      ? activeSpaceIdRef.current
      : pickDefaultSpaceId(nextSpaces);
    setActiveSpaceId(spaceId);
    activeSpaceIdRef.current = spaceId;
    const space = nextSpaces.find((item) => item.id === spaceId) || nextSpaces[0];
    if (space.kind === "personal") {
      beginInventoryLoading(0);
      await loadInventoryForOptions(personalInventoryOptions(space.id), {
        successText: "已刷新个人草稿与共享文件",
      });
      return;
    }
    const teamIds = matchedTeamIds(space);
    if (teamIds.length === 0) throw new Error("当前空间没有可刷新的团队");
    beginInventoryLoading(teamIds.length);
    await loadInventoryForOptions(teamsInventoryOptions(teamIds, space.id), {
      successText: space.kind === "org"
        ? `已刷新「${space.name}」下 ${teamIds.length} 个团队`
        : `已刷新「${space.name}」文件列表`,
    });
  }

  /** 仅重试失败来源；单项传一个 warning，全部传当前 warnings 列表。 */
  async function retryInventoryWarnings(warnings?: InventoryWarning[]) {
    const targets = warnings && warnings.length > 0 ? warnings : inventoryWarnings;
    if (targets.length === 0) throw new Error("没有可重新获取的失败来源");
    const result = await api.retryInventoryWarnings(targets);
    applyInventory(result, { announceWarnings: false, updateRefreshTime: false });
    const recovered = result.retry?.recovered ?? 0;
    const failed = result.retry?.failed ?? result.warnings.length;
    if (failed === 0) {
      setNotice({ tone: "success", text: recovered > 1 ? `已重新获取 ${recovered} 个来源` : "已重新获取该来源" });
      return;
    }
    if (recovered > 0) {
      setNotice({ tone: "warning", text: `已恢复 ${recovered} 个来源，仍有 ${failed} 个未读全` });
      return;
    }
    setNotice({ tone: "error", text: failed > 1 ? `${failed} 个来源仍未读全，可稍后再试` : "该来源仍未读全，可稍后再试" });
  }

  async function startDownload(files: FigmaFile[]) {
    // 进行中再次提交会走后端 enqueue，把新勾选追加进当前队列。
    setJob(await api.startDownload(files));
  }

  async function openFolder() {
    const result = await api.openDownloadDirectory();
    setNotice({ tone: "success", text: `已打开文件夹 ${result.path}` });
  }

  async function revealFile(savedPath: string) {
    await api.revealDownloadedFile(savedPath);
    setNotice({ tone: "success", text: "已在 Finder 中定位下载文件" });
  }

  async function clearLocalData() {
    const result = await api.clearLocalData();
    hydratedIdentityId.current = null;
    forgetChromeAccount();
    setAccessStatus({ status: "locked", reason: "本机数据已清除，请重新连接 Figma", identity: null });
    setConfig(result.config);
    setToken("");
    setAuthCookie("");
    setAuth(result.auth || emptyAuth);
    setTeams([]);
    setOrgs([]);
    setSpaces([]);
    setActiveSpaceId("");
    setProjects([]);
    setInventoryWarnings([]);
    setSelected(new Set());
    setJob(null);
    setDownloadHistory([]);
    setInventoryProgress(null);
    setCreatorIndex(emptyCreatorIndex);
    setBootstrap(emptyBootstrap);
    setLastRefreshedAt(null);
    setView("setup");
    setNotice({ tone: "success", text: "本机凭据、文件列表缓存、下载历史和登录会话已清除；已下载的本地文件仍保留" });
  }

  async function openLoginSession({ replace = false } = {}) {
    // 主动换号时清掉旧 Token 配对状态，避免界面继续显示上一个账号。
    if (replace) {
      hydratedIdentityId.current = null;
      forgetChromeAccount();
      setToken("");
      setAuthCookie("");
      setAccessStatus({ status: "locked", reason: "请登录新的 Figma 账号后重新校验 Token", identity: null });
      setTeams([]);
      setOrgs([]);
      setSpaces([]);
      setActiveSpaceId("");
      setProjects([]);
      setInventoryWarnings([]);
      setSelected(new Set());
      setJob(null);
      setDownloadHistory([]);
      setInventoryProgress(null);
      setCreatorIndex(emptyCreatorIndex);
      setBootstrap(emptyBootstrap);
      setLastRefreshedAt(null);
      setView("setup");
    }
    const nextAuth = await api.openLogin({ replace });
    setAuth(nextAuth);
    if (nextAuth.status === "connected" && nextAuth.identity) {
      rememberChromeAccount(nextAuth.identity);
    }
  }

  async function validateCookieInput() {
    if (!authCookie.trim()) return;
    const nextAuth = await api.loginWithCookie(authCookie, accessStatus.identity?.id || "");
    setAuth(nextAuth);
    if (nextAuth.status === "connected" && nextAuth.identity) {
      rememberChromeAccount(nextAuth.identity);
    }
    setConfig(await api.getConfig());
    // Cookie 换到新账号后，旧 Token 配对失效，必须重新校验。
    if (!identitiesMatch(accessStatus.identity, nextAuth.identity)) {
      hydratedIdentityId.current = null;
      setAccessStatus({
        status: "locked",
        reason: nextAuth.identity?.handle
          ? `网页账号已切换为 ${nextAuth.identity.handle}，请填写对应 Token 并校验`
          : "网页账号已切换，请填写对应 Token 并校验",
        identity: null,
      });
      setTeams([]);
      setOrgs([]);
      setSpaces([]);
      setActiveSpaceId("");
      setProjects([]);
      setInventoryWarnings([]);
      setSelected(new Set());
      setLastRefreshedAt(null);
    }
  }

  return (
    <>
      {notice && view !== "bootstrap" && (
        <Alert variant={notice.tone === "error" ? "destructive" : notice.tone} className="fixed left-1/2 top-20 z-[60] max-w-[min(92vw,720px)] -translate-x-1/2 items-center gap-2 py-2.5 pr-2 shadow-sm">
          {notice.tone === "success" ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <CircleAlert className="h-4 w-4 shrink-0" />}
          <AlertDescription className="flex-1 leading-5">{notice.text}</AlertDescription>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="h-7 w-7 shrink-0"
            aria-label="关闭提示"
            onClick={() => setNotice(null)}
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </Alert>
      )}

      {view === "setup" ? (
        <SetupPage
          config={config}
          auth={auth}
          accessStatus={accessStatus}
          credentialsPaired={credentialsPaired}
          token={token}
          authCookie={authCookie}
          busy={busy}
          canOpenWorkspace={canOpenWorkspace}
          rememberedAccount={rememberedAccount}
          onTokenChange={setToken}
          onTokenCommit={() => perform("token-verify", validateTokenInput)}
          onCookieChange={setAuthCookie}
          onCookieCommit={() => perform("cookie-verify", validateCookieInput)}
          onOpenLogin={(options) => perform("login", () => openLoginSession(options))}
          onContinue={() => canOpenWorkspace ? setView("workspace") : perform("verify", verifyAndEnterWorkspace)}
          onOpenWorkspace={() => setView("workspace")}
          onClearLocalData={() => perform("clear-local-data", clearLocalData)}
        />
      ) : view === "bootstrap" ? (
        <BootstrapLoadingPage
          progress={bootstrap}
          onRetry={() => perform("verify", verifyAndEnterWorkspace)}
          onBack={() => {
            setBootstrap(emptyBootstrap);
            setView("setup");
          }}
        />
      ) : (
        <WorkspacePage
          accessStatus={accessStatus}
          config={config}
          auth={auth}
          teams={teams}
          spaces={spaces}
          activeSpaceId={activeSpaceId}
          onActiveSpaceChange={handleActiveSpaceChange}
          projects={projects}
          inventoryWarnings={inventoryWarnings}
          selected={selected}
          job={job}
          downloadHistory={downloadHistory}
          creatorIndex={creatorIndex}
          lastRefreshedAt={lastRefreshedAt}
          refreshedAtBySource={refreshedAtBySource}
          inventoryLoading={inventoryLoading}
          inventoryProgress={inventoryProgress}
          busy={busy}
          onSelectedChange={setSelected}
          onRefresh={() => perform("inventory", refreshInventory)}
          onRetryInventoryWarnings={(warnings) => perform(
            warnings?.length === 1
              ? `retry-warning-${warnings[0].source || "team"}-${warnings[0].teamId}-${warnings[0].projectId}`
              : "retry-warnings",
            () => retryInventoryWarnings(warnings),
          )}
          onStartDownload={(files) => perform("download", () => startDownload(files))}
          onPauseAll={() => perform("pause-all", async () => setJob(await api.pauseAllDownloads()))}
          onResumeAll={() => perform("resume-all", async () => setJob(await api.resumeAllDownloads()))}
          onClearAll={() => perform("clear-all", async () => {
            setJob(await api.clearAllDownloads());
            setSelected(new Set());
          })}
          onPauseItem={(key) => perform(`pause-${key}`, async () => setJob(await api.pauseDownloadItem(key)))}
          onResumeItem={(key) => perform(`resume-${key}`, async () => setJob(await api.resumeDownloadItem(key)))}
          onClearItem={(key) => perform(`clear-${key}`, async () => {
            setJob(await api.clearDownloadItem(key));
            setSelected((current) => new Set([...current].filter((selectedKey) => selectedKey !== key)));
          })}
          onRetry={() => perform("retry", async () => setJob(await api.retryDownload()))}
          onOpenFolder={() => perform("open-folder", openFolder)}
          onRevealFile={(savedPath) => perform("reveal-file", () => revealFile(savedPath))}
          onOpenSetup={() => setView("setup")}
          onClearLocalData={() => perform("clear-local-data", clearLocalData)}
        />
      )}
    </>
  );
}
