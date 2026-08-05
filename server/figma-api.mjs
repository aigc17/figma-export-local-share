/**
 * [INPUT]: 依赖 Figma REST API 的 me、teams/projects、projects/files（含 branch_data）与 files/meta 端点，接收 PAT
 * [OUTPUT]: 对外提供 PAT 身份验证、Design/FigJam/Slides 文件与分支归一化、文件创建者读取、单项目/单团队/多团队清单加载，并把 Figma 英文错误/网络失败规范化为中文可读提示
 * [POS]: server 的官方 API 防腐层，不向上层泄漏 Figma 字段命名、底层 fetch 异常与错误结构；产品边界只纳入可本地保存的 Design/FigJam/Slides；所有请求过共享限流时钟，429 全额尊重 retry-after 重试后才浮出
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
const apiRoot = "https://api.figma.com/v1";

/** 把 Figma 英文错误翻成用户可读中文，避免 toast 直接甩出 Token expired。 */
export function translateFigmaApiError(rawMessage, status) {
  const message = String(rawMessage || "").trim();
  const lower = message.toLowerCase();

  if (!message && status === 401) return "Access Token 无效或已过期，请重新生成后粘贴";
  if (!message && status === 403) return "当前 Token 没有权限访问该资源";
  if (!message && status === 429) return "Figma 请求过于频繁，请稍后再试";
  if (!message) return status ? `Figma API 返回 ${status}` : "Figma API 请求失败";

  if (/token expired|expired token|token has expired/.test(lower)) {
    return "Access Token 已过期，请到 Figma 重新生成后粘贴";
  }
  if (/invalid token|token is invalid|not a valid|invalid access token/.test(lower)) {
    return "Access Token 无效，请检查是否完整复制";
  }
  if (/revoked|disabled/.test(lower) && /token/.test(lower)) {
    return "Access Token 已失效，请重新生成";
  }
  if (status === 401 || /unauthorized|unauthenticated/.test(lower)) {
    return "Access Token 无效或已过期，请重新生成后粘贴";
  }
  if (status === 403 || /permission|forbidden|don't seem to have permission|do not have access/.test(lower)) {
    return "当前 Token 没有权限访问该资源";
  }
  if (status === 404 || /not found/.test(lower)) {
    return "Figma 资源不存在或无权访问";
  }
  if (status === 429 || /rate limit|too many requests/.test(lower)) {
    return "Figma 请求过于频繁，请稍后再试";
  }
  // 已是中文或未知英文：中文原样返回；英文包一层说明，避免裸英文弹窗。
  if (/[\u4e00-\u9fff]/.test(message)) return message;
  return `Figma 返回错误：${message}`;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ── 共享限流时钟：Figma 配额按 Token 计，清单刷新与后台创建者索引走同一个闸门。
//    任何一处 429 都推进时钟让所有在途请求一起等；单独抢跑只会再吃一次 429。──
let rateLimitedUntil = 0;

async function request(pathname, accessToken, { maxAttempts = 5, sleepImpl = sleep } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    const holdMs = rateLimitedUntil - Date.now();
    if (holdMs > 0) await sleepImpl(holdMs);
    let response;
    try {
      response = await fetch(`${apiRoot}${pathname}`, {
        headers: { "X-Figma-Token": accessToken },
        signal: AbortSignal.timeout(30_000),
      });
    } catch (error) {
      const timedOut = error?.name === "TimeoutError"
        || error?.name === "AbortError"
        || error?.cause?.code === "UND_ERR_CONNECT_TIMEOUT";
      const normalized = new Error(timedOut
        ? "连接 Figma 官方 API 超时，请检查网络或代理后重试"
        : "无法连接 Figma 官方 API，请检查网络或代理后重试");
      normalized.status = timedOut ? 504 : 502;
      normalized.cause = error;
      throw normalized;
    }
    const data = await response.json().catch(() => ({}));
    if (response.ok) return data;

    const retryAfterHeader = response.headers.get("retry-after");
    if (response.status === 429) {
      // 官方 retry-after 是权威等待值，掐短它只会白送一次失败；没有头才用指数退避估。
      const waitMs = retryAfterHeader === null
        ? Math.min(5000 * 2 ** (attempt - 1), 60_000)
        : Math.min(Math.max(Number(retryAfterHeader) || 0, 0) * 1000, 120_000);
      rateLimitedUntil = Math.max(rateLimitedUntil, Date.now() + waitMs);
      if (attempt < maxAttempts) continue;
    }

    const error = new Error(translateFigmaApiError(data.err || data.message, response.status));
    error.status = response.status;
    error.retryAfterMs = Math.max(0, Number(retryAfterHeader) || 0) * 1000;
    throw error;
  }
}

export async function loadFileCreator(fileKey, accessToken) {
  const metadata = await request(`/files/${encodeURIComponent(fileKey)}/meta`, accessToken);
  const creator = metadata?.file?.creator;
  return creator?.id ? {
    id: String(creator.id),
    handle: creator.handle || "",
  } : null;
}

export async function validateAccessToken(accessToken) {
  if (!accessToken) throw new Error("请先填写 Figma Access Token");
  const identity = await request("/me", accessToken);
  return {
    id: String(identity.id || ""),
    email: identity.email || "",
    handle: identity.handle || identity.email || "Figma 用户",
  };
}

/** 把 projects/files 响应规范化为本机清单项目（含分支展开与产品过滤）。 */
function normalizeProjectFiles(project, teamId, files = []) {
  const projectId = String(project.id);
  const projectName = project.name || projectId;
  const filesWithBranches = files.flatMap((file) => [
    file,
    ...(file.branches || []).map((branch) => ({
      ...branch,
      name: `${file.name} / ${branch.name}`,
      editor_type: branch.editor_type || file.editor_type,
      thumbnail_url: branch.thumbnail_url || file.thumbnail_url,
      last_modified: branch.last_modified || file.last_modified,
    })),
  ]);
  return {
    id: projectId,
    name: projectName,
    teamId,
    files: filesWithBranches.map((file) => ({
      key: file.key,
      name: file.name,
      projectId,
      projectName,
      teamId,
      lastModified: file.last_modified,
      thumbnailUrl: file.thumbnail_url,
      editorType: file.editor_type || "figma",
    })).filter((file) => ["figma", "figjam", "slides"].includes(file.editorType)),
  };
}

/** 仅重试单个失败项目：直接打 projects/files，不重拉整队。 */
export async function loadProjectInventory({ teamId, projectId, projectName }, accessToken) {
  if (!accessToken) throw new Error("请先保存 Figma Access Token");
  if (!projectId) throw new Error("缺少项目 ID，无法重新获取");
  const { files = [] } = await request(`/projects/${encodeURIComponent(projectId)}/files?branch_data=true`, accessToken);
  return {
    projects: [normalizeProjectFiles({ id: projectId, name: projectName || projectId }, teamId, files)],
    warnings: [],
  };
}

export async function loadTeamInventory(teamId, accessToken) {
  if (!accessToken) throw new Error("请先保存 Figma Access Token");
  if (!teamId) throw new Error("请先填写 Team ID");

  const { projects = [] } = await request(`/teams/${teamId}/projects`, accessToken);
  const inventory = [];
  const warnings = [];

  for (const project of projects) {
    try {
      const { files = [] } = await request(`/projects/${project.id}/files?branch_data=true`, accessToken);
      inventory.push(normalizeProjectFiles(project, teamId, files));
    } catch (error) {
      warnings.push({
        teamId,
        projectId: String(project.id),
        projectName: project.name,
        status: error.status || null,
        message: error.message,
      });
    }
  }

  return { projects: inventory, warnings };
}

export async function loadTeamsInventory(teamIds, accessToken, onProgress) {
  if (!teamIds.length) throw new Error("请至少选择一个团队");
  const projects = [];
  const warnings = [];
  const concurrency = 3;
  let completedTeams = 0;
  const completedTeamIds = [];

  const report = () => {
    onProgress?.({
      totalTeams: teamIds.length,
      completedTeams,
      completedTeamIds: [...completedTeamIds],
      projectCount: projects.length,
      fileCount: projects.reduce((sum, project) => sum + project.files.length, 0),
      projects: [...projects],
      warnings: [...warnings],
    });
  };
  report();

  for (let index = 0; index < teamIds.length; index += concurrency) {
    const batch = teamIds.slice(index, index + concurrency);
    const results = await Promise.allSettled(batch.map((teamId) => loadTeamInventory(teamId, accessToken)));
    results.forEach((result, resultIndex) => {
      const teamId = batch[resultIndex];
      if (result.status === "fulfilled") {
        projects.push(...result.value.projects);
        warnings.push(...result.value.warnings);
      } else {
        warnings.push({ teamId, projectId: "", projectName: `团队 ${teamId}`, status: result.reason?.status || null, message: result.reason?.message || "团队读取失败" });
      }
    });
    completedTeams += batch.length;
    completedTeamIds.push(...batch);
    report();
  }

  return { projects, warnings };
}
