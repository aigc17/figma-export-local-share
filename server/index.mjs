/**
 * [INPUT]: 依赖 Express、AccessController、config-store、Figma REST 清单、BrowserSession、CreatorIndex、DownloadHistory 与 DownloadManager
 * [OUTPUT]: 对外提供 4310 API：本机数据清除、Chrome replace 换号、Cookie 先建会话再写配置、渐进清单、失败来源局部重试与本地下载
 * [POS]: server 的组合根，先成功监听端口，再用已保存 Cookie 自动恢复网页会话并校验 Token 与缓存 owner；清除/换号必须断开旧会话
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import express from "express";
import { AccessController } from "./access-control.mjs";
import { BrowserSession } from "./figma-session/browser-session.mjs";
import { identitiesMatch } from "./figma-session/workspaces.mjs";
import { clearConfig, getConfig, getPublicConfig, updateConfig } from "./storage/config-store.mjs";
import { CreatorIndex } from "./creator-index.mjs";
import { DownloadManager } from "./downloads/download-manager.mjs";
import { DownloadHistory } from "./downloads/download-history.mjs";
import { InventoryCache } from "./storage/inventory-cache.mjs";
import { loadProjectInventory, loadTeamInventory, loadTeamsInventory, validateAccessToken } from "./figma-api.mjs";
import { isPathInside } from "./downloads/path-utils.mjs";

// 本服务长时间驱动 Playwright 浏览器，个别页面事件的迟到 rejection 不应
// 杀死整个下载队列；进程级兜底把证据落盘到 .local/server-errors.log
// 供事后根因分析，进程保持存活。
function recordFatal(kind, reason) {
  const detail = reason instanceof Error ? `${reason.message}\n${reason.stack || ""}` : String(reason);
  const line = `[${new Date().toISOString()}] ${kind}: ${detail}\n`;
  console.error(line.trimEnd());
  try {
    fs.mkdirSync(path.resolve(".local"), { recursive: true });
    fs.appendFileSync(path.resolve(".local/server-errors.log"), line);
  } catch {
    // 留证失败不再抛出，避免兜底本身引发二次崩溃。
  }
}
process.on("unhandledRejection", (reason) => recordFatal("unhandledRejection", reason));
process.on("uncaughtException", (error) => recordFatal("uncaughtException", error));

const app = express();
// Chrome / Cookie 登录成功后，把 authn 落到项目本地 .local/config.json，重启可自动恢复。
const browserSession = new BrowserSession({
  onAuthCookie: (authCookie) => {
    if (!authCookie) return;
    updateConfig({ authCookie });
  },
});
const downloadHistory = new DownloadHistory();
const inventoryCache = new InventoryCache();
const creatorIndex = new CreatorIndex();
const downloadManager = new DownloadManager(browserSession, getConfig, downloadHistory);
const port = Number(process.env.PORT) || 4310;
let markServerReady;
const serverReadyPromise = new Promise((resolve) => {
  markServerReady = resolve;
});

async function clearAccountCaches() {
  await downloadManager.clearAll();
  inventoryCache.clear();
  downloadHistory.clear();
  creatorIndex.clear();
}

const accessController = new AccessController({
  getAccessToken: () => getConfig().accessToken,
  getCacheState: () => inventoryCache.getSnapshot(),
  resetAccountCaches: clearAccountCaches,
  validateIdentity: validateAccessToken,
});
const accessBootstrapPromise = serverReadyPromise.then(() => accessController.initialize());
// Cookie 恢复时优先钉到 Token 身份，避免多账号 map 默认落到 Lexin 等第一个账号。
const browserBootstrapPromise = serverReadyPromise.then(async () => {
  await accessBootstrapPromise;
  const preferredUserId = accessController.getIdentity()?.id || "";
  return browserSession.initialize(getConfig().authCookie, preferredUserId);
});

async function requirePairedIdentity() {
  await Promise.all([accessBootstrapPromise, browserBootstrapPromise]);
  const tokenIdentity = accessController.requireUnlocked();
  const browserIdentity = browserSession.requireIdentity();
  if (!identitiesMatch(tokenIdentity, browserIdentity)) {
    const error = new Error(`网页登录账号 ${browserIdentity.handle} 与 Token 账号 ${tokenIdentity.handle} 不一致`);
    error.status = 409;
    throw error;
  }
  return tokenIdentity;
}

function attachTeamNames(projects, teams) {
  const names = new Map(teams.map((team) => [String(team.id), team.name]));
  return projects.map((project) => {
    const teamName = project.teamName || names.get(String(project.teamId)) || `团队 ${project.teamId}`;
    return {
      ...project,
      teamName,
      files: project.files.map((file) => ({ ...file, teamName })),
    };
  });
}

// 全选大清单入队时 files 数组可达数千项（含缩略图等长字段），1mb 会直接 413。
app.use(express.json({ limit: "16mb" }));

function asyncRoute(handler) {
  return (request, response, next) => Promise.resolve(handler(request, response, next)).catch(next);
}

function openInFinder(arguments_) {
  return new Promise((resolve, reject) => {
    const child = spawn("open", arguments_, { stdio: "ignore" });
    child.once("error", reject);
    child.once("exit", (code) => code === 0 ? resolve() : reject(new Error(`无法打开 Finder (${code})`)));
  });
}

const publicApiRoutes = new Set([
  "GET /health",
  "GET /access/status",
  "DELETE /local-data",
  "GET /config",
  "PUT /config",
  "POST /auth/login",
  "POST /auth/cookie",
  "GET /auth/status",
  "POST /auth/token/verify",
]);

app.use("/api", asyncRoute(async (request, _response, next) => {
  if (publicApiRoutes.has(`${request.method} ${request.path}`)) {
    next();
    return;
  }
  await accessBootstrapPromise;
  await requirePairedIdentity();
  next();
}));

app.get("/api/health", (_request, response) => response.json({ ok: true }));
app.get("/api/access/status", asyncRoute(async (_request, response) => {
  await accessBootstrapPromise;
  response.json(accessController.getStatus());
}));
app.get("/api/config", (_request, response) => response.json(getPublicConfig()));
app.put("/api/config", (request, response) => {
  const previousConfig = getConfig();
  const nextConfig = updateConfig(request.body || {});
  if (typeof request.body?.accessToken === "string" && request.body.accessToken.trim() && request.body.accessToken.trim() !== previousConfig.accessToken) {
    accessController.lock("Token 已更新，请重新验证身份");
  }
  response.json(nextConfig);
});
app.delete("/api/local-data", asyncRoute(async (_request, response) => {
  accessController.lock("正在清除本机数据");
  await clearAccountCaches();
  // reset 会关掉专用 Chrome 并删除持久 Profile，避免旧账号会话在清除后复活。
  await browserSession.reset();
  fs.rmSync(path.resolve(".auth/target-profile"), { recursive: true, force: true });
  const stateDirectory = path.resolve(".local");
  if (fs.existsSync(stateDirectory)) {
    for (const entry of fs.readdirSync(stateDirectory)) {
      if (entry === "last-download-wait.png" || /-discovery\.(png|json)$/.test(entry) || entry.startsWith("cloud-copy")) {
        fs.rmSync(path.join(stateDirectory, entry), { force: true, recursive: true });
      }
    }
  }
  const config = clearConfig();
  accessController.lock("本机数据已清除，请重新连接 Figma");
  response.json({ ok: true, config, auth: browserSession.getStatus() });
}));
app.post(
  "/api/config/open-download",
  asyncRoute(async (_request, response) => {
    const downloadPath = getConfig().downloadPath;
    fs.mkdirSync(downloadPath, { recursive: true });
    await openInFinder([downloadPath]);
    response.json({ ok: true, path: downloadPath });
  }),
);

app.post(
  "/api/config/reveal-file",
  asyncRoute(async (request, response) => {
    const downloadPath = path.resolve(getConfig().downloadPath);
    const savedPath = path.resolve(String(request.body?.path || ""));
    if (!isPathInside(downloadPath, savedPath)) {
      return response.status(400).json({ error: "只能定位当前保存目录内的下载文件" });
    }
    const stats = fs.existsSync(savedPath) ? fs.statSync(savedPath) : null;
    if (!stats?.isFile()) return response.status(404).json({ error: "本地文件不存在，可能已被移动或删除" });
    await openInFinder(["-R", savedPath]);
    response.json({ ok: true, path: savedPath });
  }),
);

app.post(
  "/api/auth/login",
  asyncRoute(async (request, response) => {
    const replace = Boolean(request.body?.replace);
    response.status(202).json(await browserSession.openLogin({ replace }));
  }),
);
app.post(
  "/api/auth/cookie",
  asyncRoute(async (request, response) => {
    // 先用新 Cookie 建立会话并读出真实身份，成功后再写入配置，避免无效 Cookie 覆盖旧凭据。
    // preferredUserId：多账号 Cookie map 时钉到 Token / 调用方指定的用户，避免默认第一个（常是公司号）。
    const preferredUserId = String(request.body?.preferredUserId || accessController.getIdentity()?.id || "").trim();
    // loginWithCookie 内部会通过 onAuthCookie 回写规范化后的值；这里不再用原始粘贴值覆盖。
    const authStatus = await browserSession.loginWithCookie(request.body?.authCookie, preferredUserId);
    const config = getPublicConfig();
    response.json({ ...authStatus, authCookieConfigured: config.authCookieConfigured });
  }),
);
app.get("/api/auth/status", asyncRoute(async (_request, response) => {
  // 不阻塞在启动 Cookie 复验上：复验可能要开 Chrome 几十秒，期间用户手动登录
  // 的状态必须能立刻被前端轮询看到，否则会误显示“登录窗口已关闭”。
  response.json(browserSession.getStatus());
}));
app.post(
  "/api/auth/token/verify",
  asyncRoute(async (request, response) => {
    const state = request.body?.allowCacheReset
      ? await accessController.verifyForEntry()
      : await accessController.verifySavedIdentity();
    if (state.status !== "unlocked") return response.status(401).json({ error: state.reason });
    response.json(state.identity);
  }),
);
app.get("/api/auth/teams", (_request, response) => {
  const snapshot = inventoryCache.getSnapshot();
  // 兼容旧客户端：仍返回数组；新客户端读 /api/auth/workspaces。
  response.json(snapshot.teams);
});
app.get("/api/auth/workspaces", (_request, response) => {
  const snapshot = inventoryCache.getSnapshot();
  response.json({
    orgs: snapshot.orgs || [],
    teams: snapshot.teams || [],
    spaces: snapshot.spaces || [],
  });
});
app.post(
  "/api/auth/teams",
  asyncRoute(async (_request, response) => {
    const identity = accessController.requireUnlocked();
    const discovered = await browserSession.discoverTeams(identity.id);
    const payload = Array.isArray(discovered)
      ? { orgs: [], teams: discovered, spaces: [] }
      : {
          orgs: discovered.orgs || [],
          teams: discovered.teams || [],
          spaces: discovered.spaces || [],
        };
    inventoryCache.saveTeams(payload.teams, identity.id, { orgs: payload.orgs, spaces: payload.spaces });
    // 保持旧返回形态（teams 数组），新字段走 workspaces 或同响应扩展。
    response.json(payload.teams);
  }),
);
app.post(
  "/api/auth/workspaces",
  asyncRoute(async (_request, response) => {
    const identity = accessController.requireUnlocked();
    const discovered = await browserSession.discoverTeams(identity.id);
    const payload = Array.isArray(discovered)
      ? { orgs: [], teams: discovered, spaces: [] }
      : {
          orgs: discovered.orgs || [],
          teams: discovered.teams || [],
          spaces: discovered.spaces || [],
        };
    inventoryCache.saveTeams(payload.teams, identity.id, { orgs: payload.orgs, spaces: payload.spaces });
    response.json(payload);
  }),
);

app.get("/api/inventory", (_request, response) => {
  const cached = inventoryCache.getSnapshot();
  const namedProjects = attachTeamNames(cached.projects, cached.teams);
  response.json({
    ...cached,
    projects: downloadHistory.annotate(namedProjects, getConfig().downloadPath),
    cached: true,
  });
});

const inventoryProgress = {
  status: "idle",
  stage: "idle",
  totalTeams: 0,
  completedTeams: 0,
  completedTeamIds: [],
  projectCount: 0,
  fileCount: 0,
  startedAt: null,
  teamsComplete: false,
  draftsComplete: false,
  sharedComplete: false,
};

let creatorBootstrapPromise = null;

async function getCreatorSnapshot() {
  const snapshot = creatorIndex.getSnapshot();
  const cached = inventoryCache.getSnapshot();
  if (snapshot.status !== "idle" || cached.projects.length === 0 || !getConfig().accessToken) return snapshot;
  if (!creatorBootstrapPromise) {
    creatorBootstrapPromise = (async () => {
      try {
        const identity = await validateAccessToken(getConfig().accessToken);
        return creatorIndex.start(cached.projects, getConfig().accessToken, identity.id);
      } catch {
        return creatorIndex.getSnapshot();
      } finally {
        creatorBootstrapPromise = null;
      }
    })();
  }
  return creatorBootstrapPromise;
}

app.get("/api/inventory/progress", (_request, response) => response.json(inventoryProgress));
app.get("/api/inventory/creators", asyncRoute(async (_request, response) => response.json(await getCreatorSnapshot())));

/**
 * 只重试「未完整读取」的来源：可传 warnings 子集，也可省略表示重试缓存里全部告警。
 * 成功项从 warnings 移除并写入清单；仍失败则保留/更新对应 warning。
 */
app.post(
  "/api/inventory/retry-warnings",
  asyncRoute(async (request, response) => {
    if (inventoryProgress.status === "loading") {
      response.status(409).json({ error: "文件清单正在获取中，请等待当前任务完成后再重试失败来源" });
      return;
    }
    const ownerId = accessController.requireUnlocked().id;
    const config = getConfig();
    const cached = inventoryCache.getSnapshot();
    const requested = Array.isArray(request.body?.warnings) ? request.body.warnings : null;
    const targets = (requested && requested.length > 0 ? requested : cached.warnings || [])
      .map((warning) => ({
        source: warning?.source || "team",
        teamId: String(warning?.teamId || ""),
        projectId: String(warning?.projectId || ""),
        projectName: String(warning?.projectName || warning?.projectId || warning?.teamId || "未知来源"),
        status: warning?.status ?? null,
        message: warning?.message || "",
      }))
      .filter((warning) => warning.teamId || warning.projectId || warning.source === "drafts" || warning.source === "shared");

    if (targets.length === 0) {
      response.status(400).json({ error: "没有可重新获取的失败来源" });
      return;
    }

    const targetKeys = new Set(targets.map((warning) => warningKey(warning)));
    const remainingWarnings = (cached.warnings || []).filter((warning) => !targetKeys.has(warningKey(warning)));
    const recoveredProjects = [];
    const nextWarnings = [...remainingWarnings];
    const replaceTeamIds = new Set();
    const replaceProjectIds = new Set();
    let recoveredCount = 0;
    let stillFailedCount = 0;

    // 按来源串行重试，给 429 配额喘息，避免批量并发再次撞限流。
    for (const warning of targets) {
      try {
        if (warning.source === "drafts" || warning.projectId === "drafts") {
          const draftProject = await browserSession.discoverDrafts();
          recoveredProjects.push(draftProject);
          replaceTeamIds.add(String(draftProject.teamId || "personal-space"));
          replaceProjectIds.add(String(draftProject.id || "drafts"));
          recoveredCount += 1;
          continue;
        }
        if (warning.source === "shared" || warning.projectId === "shared-with-me") {
          const knownKeys = [
            ...cached.projects.filter((project) => project.source !== "shared").flatMap((project) => project.files.map((file) => file.key)),
            ...recoveredProjects.filter((project) => project.source !== "shared").flatMap((project) => project.files.map((file) => file.key)),
          ];
          const sharedProject = await browserSession.discoverSharedFiles([...new Set(knownKeys)]);
          recoveredProjects.push(sharedProject);
          replaceTeamIds.add(String(sharedProject.teamId || "shared-space"));
          replaceProjectIds.add(String(sharedProject.id || "shared-with-me"));
          recoveredCount += 1;
          continue;
        }
        if (warning.projectId) {
          const result = await loadProjectInventory(warning, config.accessToken);
          recoveredProjects.push(...result.projects);
          replaceProjectIds.add(String(warning.projectId));
          recoveredCount += 1;
          continue;
        }
        // 整队失败：重拉该团队全部项目
        const result = await loadTeamInventory(warning.teamId, config.accessToken);
        recoveredProjects.push(...result.projects);
        replaceTeamIds.add(String(warning.teamId));
        if (result.warnings.length) {
          nextWarnings.push(...result.warnings);
          stillFailedCount += result.warnings.length;
        } else {
          recoveredCount += 1;
        }
      } catch (error) {
        stillFailedCount += 1;
        nextWarnings.push({
          source: warning.source || "team",
          teamId: warning.teamId,
          projectId: warning.projectId,
          projectName: warning.projectName,
          status: error?.status || null,
          message: error?.message || "重新获取失败",
        });
      }
    }

    const merged = inventoryCache.mergeRetry(
      { projects: recoveredProjects },
      {
        ownerId,
        replaceTeamIds: [...replaceTeamIds],
        replaceProjectIds: [...replaceProjectIds],
        warnings: nextWarnings,
      },
    );
    if (recoveredProjects.length > 0) {
      creatorIndex.start(merged.projects, config.accessToken, ownerId);
    }
    const namedProjects = attachTeamNames(merged.projects, merged.teams);
    response.json({
      ...merged,
      projects: downloadHistory.annotate(namedProjects, config.downloadPath),
      cached: true,
      retry: { requested: targets.length, recovered: recoveredCount, failed: stillFailedCount },
    });
  }),
);

function warningKey(warning) {
  return `${warning?.source || "team"}:${warning?.teamId || ""}:${warning?.projectId || ""}`;
}

app.post(
  "/api/inventory",
  asyncRoute(async (request, response) => {
    if (inventoryProgress.status === "loading") {
      response.status(409).json({ error: "文件清单正在获取中，请等待当前任务完成" });
      return;
    }
    const config = getConfig();
    const body = request.body || {};
    // 默认只抓请求指定的团队/个人源；未指定时才回退 config.teamIds（兼容旧客户端）。
    // 目的：避免一登录就扫全账号所有团队触发 REST 风控。
    const requestedTeamIds = Array.isArray(body.teamIds)
      ? body.teamIds.map((id) => String(id || "").trim()).filter(Boolean)
      : null;
    const teamIds = requestedTeamIds && requestedTeamIds.length > 0
      ? [...new Set(requestedTeamIds)]
      : [...new Set((config.teamIds || []).map((id) => String(id || "").trim()).filter(Boolean))];
    const includeDrafts = body.includeDrafts === undefined ? teamIds.length === 0 : Boolean(body.includeDrafts);
    const includeShared = body.includeShared === undefined ? includeDrafts : Boolean(body.includeShared);
    if (teamIds.length === 0 && !includeDrafts && !includeShared) {
      response.status(400).json({ error: "请指定要获取的团队，或个人草稿 / 共享来源" });
      return;
    }

    Object.assign(inventoryProgress, {
      status: "loading",
      stage: teamIds.length > 0 ? "teams" : includeDrafts ? "drafts" : "shared",
      totalTeams: teamIds.length,
      completedTeams: 0,
      completedTeamIds: [],
      projectCount: 0,
      fileCount: 0,
      startedAt: new Date().toISOString(),
      teamsComplete: teamIds.length === 0,
      draftsComplete: !includeDrafts,
      sharedComplete: !includeShared,
      scope: {
        spaceId: body.spaceId ? String(body.spaceId) : "",
        teamIds,
        includeDrafts,
        includeShared,
      },
    });
    try {
      const ownerId = accessController.requireUnlocked().id;
      const inventory = { projects: [], warnings: [] };
      const touchedSourceIds = [];

      if (teamIds.length > 0) {
        const teamInventory = await loadTeamsInventory(teamIds, config.accessToken, (progress) => {
          const { projects: partialProjects, warnings: partialWarnings, ...publicProgress } = progress;
          Object.assign(inventoryProgress, publicProgress);
          if (progress.completedTeamIds.length > 0) {
            inventoryCache.mergeInventory(
              { projects: partialProjects, warnings: partialWarnings },
              progress.completedTeamIds,
              ownerId,
              { markRefreshed: false },
            );
          }
        });
        inventory.projects.push(...teamInventory.projects);
        inventory.warnings.push(...teamInventory.warnings);
        touchedSourceIds.push(...teamIds);
      }
      inventoryProgress.teamsComplete = true;
      inventoryProgress.completedTeams = teamIds.length;
      inventoryProgress.totalTeams = teamIds.length;
      inventoryProgress.fileCount = inventory.projects.reduce((sum, project) => sum + (project.files?.length || 0), 0);
      inventoryProgress.projectCount = inventory.projects.length;

      const teamSnapshot = inventoryCache.getSnapshot();
      creatorIndex.start(teamSnapshot.projects, config.accessToken, ownerId);

      if (includeDrafts) {
        inventoryProgress.stage = "drafts";
        let draftProject = null;
        try {
          draftProject = await browserSession.discoverDrafts();
          inventoryProgress.fileCount += draftProject.files.length;
        } catch (error) {
          inventory.warnings.push({
            source: "drafts",
            teamId: "personal-space",
            projectId: "drafts",
            projectName: "个人空间 / 草稿",
            status: error?.status || null,
            message: error?.message || "草稿读取失败",
          });
        }
        if (draftProject) {
          inventory.projects.push(draftProject);
          inventoryProgress.projectCount += 1;
        }
        touchedSourceIds.push("personal-space");
        inventoryCache.mergeInventory(
          inventory,
          [...teamIds, "personal-space"],
          ownerId,
          { markRefreshed: false },
        );
      }
      inventoryProgress.draftsComplete = true;
      creatorIndex.start(inventoryCache.getSnapshot().projects, config.accessToken, ownerId);

      if (includeShared) {
        inventoryProgress.stage = "shared";
        let sharedProject = null;
        try {
          const cachedKnownKeys = inventoryCache.getSnapshot().projects
            .filter((project) => project.source !== "shared")
            .flatMap((project) => project.files.map((file) => file.key));
          const currentKnownKeys = inventory.projects.flatMap((project) => project.files.map((file) => file.key));
          sharedProject = await browserSession.discoverSharedFiles([...new Set([...cachedKnownKeys, ...currentKnownKeys])]);
          inventoryProgress.fileCount += sharedProject.files.length;
        } catch (error) {
          inventory.warnings.push({
            source: "shared",
            teamId: "shared-space",
            projectId: "shared-with-me",
            projectName: "与我共享 / 直接共享",
            status: error?.status || null,
            message: error?.message || "共享文件读取失败",
          });
        }
        if (sharedProject) {
          inventory.projects.push(sharedProject);
          inventoryProgress.projectCount += 1;
        }
        touchedSourceIds.push("shared-space");
      }
      inventoryProgress.sharedComplete = true;

      const refreshedSources = [...new Set(touchedSourceIds)];
      const cached = inventoryCache.mergeInventory(inventory, refreshedSources, ownerId, { markRefreshed: true });
      creatorIndex.start(cached.projects, config.accessToken, ownerId);
      inventoryProgress.status = "done";
      inventoryProgress.stage = "done";
      const namedProjects = attachTeamNames(cached.projects, cached.teams);
      response.json({ ...cached, projects: downloadHistory.annotate(namedProjects, config.downloadPath), cached: false });
    } catch (error) {
      inventoryProgress.status = "idle";
      inventoryProgress.stage = "idle";
      throw error;
    }
  }),
);

app.get("/api/downloads", (_request, response) => response.json(downloadManager.getSnapshot()));
app.get("/api/downloads/history", (_request, response) => response.json(downloadHistory.list()));
app.post("/api/downloads", (request, response) => response.status(202).json(downloadManager.start(request.body?.files)));
// 进行中追加与 start 等价（start 内部会 enqueue）；保留显式路由方便前端语义清晰。
app.post("/api/downloads/enqueue", (request, response) => response.status(202).json(downloadManager.enqueue(request.body?.files)));
app.post("/api/downloads/stop", asyncRoute(async (_request, response) => response.json(await downloadManager.stop())));
app.post("/api/downloads/pause", asyncRoute(async (_request, response) => response.json(await downloadManager.pauseAll())));
app.post("/api/downloads/resume", (_request, response) => response.json(downloadManager.resumeAll()));
app.delete("/api/downloads", asyncRoute(async (_request, response) => response.json(await downloadManager.clearAll())));
app.post("/api/downloads/items/:key/pause", asyncRoute(async (request, response) => response.json(await downloadManager.pauseItem(request.params.key))));
app.post("/api/downloads/items/:key/resume", (request, response) => response.json(downloadManager.resumeItem(request.params.key)));
app.delete("/api/downloads/items/:key", asyncRoute(async (request, response) => response.json(await downloadManager.removeItem(request.params.key))));
app.post("/api/downloads/retry", (_request, response) => response.status(202).json(downloadManager.retryFailed()));

const distDirectory = path.resolve("dist");
if (fs.existsSync(distDirectory)) {
  app.use(express.static(distDirectory));
  app.get("/{*path}", (_request, response) => response.sendFile(path.join(distDirectory, "index.html")));
}

app.use((error, _request, response, _next) => {
  console.error(error);
  const declaredStatus = Number(error?.status);
  const status = declaredStatus >= 400 && declaredStatus <= 599 ? declaredStatus : 400;
  response.status(status).json({ error: error.message || "未知错误" });
});

let startupErrorReported = false;

function reportServerError(error) {
  if (error?.code === "EADDRINUSE") {
    console.error(`Figma Export Local API 端口 ${port} 已被另一个实例占用，本实例不会启动专用 Chrome`);
  } else {
    console.error(error);
  }
  process.exitCode = 1;
}

const server = app.listen(port, "127.0.0.1", (error) => {
  // Express 5 会把监听失败作为回调参数传入；此时绝不能解锁浏览器启动门禁。
  if (error) {
    startupErrorReported = true;
    reportServerError(error);
    return;
  }
  markServerReady();
  console.log(`Figma Export Local running at http://127.0.0.1:${port}`);
});

server.once("error", (error) => {
  if (!startupErrorReported) reportServerError(error);
});

let shuttingDown = false;

async function shutdown(exitCode) {
  if (shuttingDown) return;
  shuttingDown = true;
  await browserSession.close();
  server.close(() => process.exit(exitCode));
  server.closeIdleConnections?.();
  setTimeout(() => {
    server.closeAllConnections?.();
    process.exit(exitCode);
  }, 1000);
}

process.once("SIGINT", () => void shutdown(130));
process.once("SIGTERM", () => void shutdown(0));
