/**
 * [INPUT]: 依赖 URL 全局对象，接收 Figma session/user state 载荷、页面链接与身份候选
 * [OUTPUT]: 对外提供 parseFigmaFileLink、identitiesMatch、parseFigmaSessionUsers、selectSessionIdentity、selectFigmaIdentity、buildFigmaWorkspaces、buildFigmaSpaces
 * [POS]: figma-session 的身份与空间纯规则层，多账号会话下判定活跃用户、组装组织/团队下拉，被 cookies 与 BrowserSession 共享
 *
 * [自指声明]
 * 1. 一旦我被更新，必须更新本文件 Header
 * 2. 影响外部接口则更新所属 CLAUDE.md
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
const fileRouteEditorTypes = {
  design: "figma",
  board: "figjam",
  slides: "slides",
  buzz: "buzz",
  make: "make",
  site: "site",
};

export function parseFigmaFileLink(href, label = "") {
  try {
    const url = new URL(href, "https://www.figma.com");
    const match = url.pathname.match(/^\/(design|board|slides|buzz|make|site)\/([^/]+)(?:\/([^/?#]+))?/i);
    if (!match) return null;
    const route = match[1].toLowerCase();
    const key = decodeURIComponent(match[2]);
    const routeName = match[3] ? decodeURIComponent(match[3]).replace(/-/g, " ") : "";
    const cleanLabel = String(label || "").split("\n").map((part) => part.trim()).find(Boolean) || "";
    return {
      key,
      name: cleanLabel || routeName || "未命名文件",
      editorType: fileRouteEditorTypes[route],
    };
  } catch {
    return null;
  }
}

export function identitiesMatch(left, right) {
  if (!left || !right) return false;
  if (left.id && right.id) return String(left.id) === String(right.id);
  return Boolean(left.email && right.email && String(left.email).toLowerCase() === String(right.email).toLowerCase());
}

export function parseFigmaSessionUsers(payload) {
  const users = payload?.meta?.users;
  if (!Array.isArray(users)) return [];
  return users
    .map((user) => ({
      id: String(user?.id || ""),
      email: String(user?.email || ""),
      handle: String(user?.handle || user?.name || user?.email || "Figma 用户"),
    }))
    .filter((user) => /^\d+$/.test(user.id));
}

// 组织与团队清单的纯组装，对齐 Figma 左上角空间切换器：
// 1) orgs = 当前用户所属组织（Org）
// 2) teams = 当前用户可见团队；无 orgId 的是 Free/Starter 个人团队
// 3) spaces = 下拉选项 = 组织 + 无组织团队（不是把别人账号的 session.teams 全端出来）
// 4) orgTeams = /api/orgs/{id}/teams 补全结果（user.meta.teams 在 Org 账号上经常只有默认 Free team）
export function buildFigmaWorkspaces(payload = {}, activeUserId = "") {
  const active = String(activeUserId || "");
  const sessionMeta = payload?.session?.meta || {};
  const userMeta = payload?.user?.meta || {};
  const orgTeams = Array.isArray(payload?.orgTeams) ? payload.orgTeams : [];
  const teamNames = new Map();
  for (const team of [
    ...(Array.isArray(sessionMeta.teams) ? sessionMeta.teams : []),
    ...orgTeams,
  ]) {
    if (!team?.id) continue;
    const id = String(team.id);
    const previous = teamNames.get(id);
    teamNames.set(id, {
      name: String(team.name || previous?.name || `团队 ${id}`),
      orgId: team.org_id ? String(team.org_id) : (previous?.orgId || ""),
      planLabel: String(
        team.seat_type
        || team.plan_key
        || team.subscription?.type
        || (typeof team.subscription === "string" ? team.subscription : "")
        || previous?.planLabel
        || "",
      ),
    });
  }

  const rawOrgUsers = [
    ...(Array.isArray(sessionMeta.org_users) ? sessionMeta.org_users : []),
    ...(Array.isArray(userMeta.org_users) ? userMeta.org_users : []),
  ].filter((entry) => entry?.org_id);
  const hasOrgUserData = rawOrgUsers.length > 0;
  // 多账号会话里 org_users 必须按 active user 过滤，避免把别人账号的 Org 挂到当前下拉。
  const memberOrgIds = new Set(rawOrgUsers
    .filter((entry) => !active || !entry.user_id || String(entry.user_id) === active)
    .map((entry) => String(entry.org_id)));
  const userOrgIds = new Set(
    (Array.isArray(userMeta.orgs) ? userMeta.orgs : [])
      .filter((org) => org?.id)
      .map((org) => String(org.id)),
  );

  const orgNameById = new Map();
  for (const org of [...(Array.isArray(userMeta.orgs) ? userMeta.orgs : []), ...(Array.isArray(sessionMeta.orgs) ? sessionMeta.orgs : [])]) {
    if (!org?.id) continue;
    const id = String(org.id);
    if (!orgNameById.has(id)) orgNameById.set(id, String(org.name || org.id));
  }
  // 有成员关系但缺名称时，仍保留组织入口（截图里的 Lexin Org）。
  for (const orgId of memberOrgIds) {
    if (!orgNameById.has(orgId)) orgNameById.set(orgId, `组织 ${orgId}`);
  }
  const orgs = [...orgNameById.entries()]
    .filter(([id]) => {
      if (userOrgIds.has(id) || memberOrgIds.has(id)) return true;
      // 完全没有成员关系信号时，才兜底 session.orgs；有 org_users 却匹配不到 = 当前用户不属于该 Org。
      return !hasOrgUserData && userOrgIds.size === 0;
    })
    .map(([id, name]) => ({ id, name }));

  const teamsById = new Map();
  const addTeam = (id, name = "", orgId = "", planLabel = "") => {
    const teamId = String(id || "").trim();
    if (!/^\d+$/.test(teamId)) return;
    const known = teamNames.get(teamId);
    const next = {
      id: teamId,
      name: String(name || known?.name || `团队 ${teamId}`),
      orgId: String(orgId || known?.orgId || ""),
      planLabel: String(planLabel || known?.planLabel || ""),
    };
    const previous = teamsById.get(teamId);
    if (!previous) {
      teamsById.set(teamId, next);
      return;
    }
    teamsById.set(teamId, {
      id: teamId,
      name: previous.name || next.name,
      orgId: previous.orgId || next.orgId,
      planLabel: previous.planLabel || next.planLabel,
    });
  };

  for (const team of Array.isArray(userMeta.teams) ? userMeta.teams : []) {
    if (!team?.id) continue;
    addTeam(team.id, team.name, team.org_id);
  }

  for (const entry of Array.isArray(userMeta.team_users) ? userMeta.team_users : []) {
    if (!entry?.team_id) continue;
    if (entry.user_id && active && String(entry.user_id) !== active) continue;
    addTeam(entry.team_id, "", "", entry.design_paid_status || entry.active_seat_type || "");
  }

  for (const role of Array.isArray(userMeta.roles) ? userMeta.roles : []) {
    if (!role?.team_id) continue;
    if (role.user_id && active && String(role.user_id) !== active) continue;
    if (role.resource_type && String(role.resource_type) !== "team") continue;
    addTeam(role.team_id);
  }

  // Org 真相来源：/api/orgs/{id}/teams。session.teams 在多账号下不可信且常缺 org_id。
  for (const team of orgTeams) {
    if (!team?.id) continue;
    const orgId = team.org_id ? String(team.org_id) : "";
    if (orgId && memberOrgIds.size > 0 && !memberOrgIds.has(orgId) && !userOrgIds.has(orgId)) continue;
    addTeam(
      team.id,
      team.name,
      orgId,
      typeof team.subscription === "string" ? team.subscription : (team.subscription?.type || ""),
    );
  }

  // 组织下的团队：即便 user.meta.teams 不全，也可从已标注 orgId 的名称表补全。
  for (const [id, known] of teamNames) {
    if (known.orgId && (memberOrgIds.has(known.orgId) || userOrgIds.has(known.orgId))) {
      addTeam(id, known.name, known.orgId, known.planLabel);
    }
  }

  // 单账号会话且仍为空时，才允许 session.teams 全量兜底。
  if (teamsById.size === 0 && teamNames.size > 0) {
    const sessionUsers = parseFigmaSessionUsers({ meta: sessionMeta });
    const singleAccount = sessionUsers.length <= 1
      || (active && sessionUsers.length > 0 && sessionUsers.every((user) => user.id === active));
    if (singleAccount) {
      for (const [id, known] of teamNames) addTeam(id, known.name, known.orgId, known.planLabel);
    }
  }

  const teams = [...teamsById.values()];
  const spaces = buildFigmaSpaces(orgs, teams);
  return { activeUserId: active, orgs, teams, spaces };
}

/** 把 orgs + teams 折叠成左上角下拉：组织一项，无组织团队各一项。 */
export function buildFigmaSpaces(orgs = [], teams = []) {
  const spaces = [];
  const seen = new Set();
  for (const org of orgs) {
    const id = String(org?.id || "").trim();
    if (!id || seen.has(`org:${id}`)) continue;
    seen.add(`org:${id}`);
    const childTeams = teams.filter((team) => String(team.orgId || "") === id);
    spaces.push({
      id: `org:${id}`,
      name: String(org.name || `组织 ${id}`),
      kind: "org",
      badge: "Org",
      orgId: id,
      teamIds: childTeams.map((team) => team.id),
    });
  }
  for (const team of teams) {
    if (team.orgId) continue;
    const id = String(team?.id || "").trim();
    if (!/^\d+$/.test(id) || seen.has(`team:${id}`)) continue;
    seen.add(`team:${id}`);
    const plan = String(team.planLabel || "").toLowerCase();
    const badge = /edu|student/.test(plan) ? "Edu" : /starter|free|view/.test(plan) || !plan ? "Free" : "Team";
    spaces.push({
      id: `team:${id}`,
      name: String(team.name || `团队 ${id}`),
      kind: "team",
      badge,
      orgId: "",
      teamIds: [id],
    });
  }
  return spaces;
}

// Figma 支持同一浏览器登录多个账号；users 顺序不代表当前视图。多账号
// 会话中活跃账号只能以显式信号（fuid/页面数据）判定，判定不了宁可返回
// 未知，也不能猜首个用户——猜错会让自动化以错误身份操作文件。
export function selectSessionIdentity(users, activeUserId = "") {
  if (!Array.isArray(users) || users.length === 0) return null;
  const active = users.find((user) => user.id === String(activeUserId));
  if (active) return active;
  return users.length === 1 ? users[0] : null;
}

export function selectFigmaIdentity(candidates = [], pageUrl = "") {
  let urlUserId = "";
  try {
    urlUserId = new URL(pageUrl).searchParams.get("fuid") || "";
  } catch {
    // 页面地址只是身份 ID 的补充来源。
  }
  const normalized = candidates.map((candidate) => ({
    id: String(candidate?.id || candidate?.userId || candidate?.user_id || candidate?.fuid || ""),
    email: String(candidate?.email || candidate?.emailAddress || candidate?.email_address || ""),
    handle: String(candidate?.handle || candidate?.name || candidate?.displayName || candidate?.display_name || candidate?.email || ""),
  })).filter((candidate) => candidate.id || candidate.email);
  const urlCandidates = normalized.filter((candidate) => candidate.id === urlUserId);
  const urlCandidate = urlCandidates.find((candidate) => candidate.email)
    || urlCandidates.find((candidate) => candidate.handle)
    || urlCandidates[0];
  if (urlUserId) {
    return {
      id: urlUserId,
      email: urlCandidate?.email || "",
      handle: urlCandidate?.handle || urlCandidate?.email || "Figma 用户",
    };
  }
  // Figma 的 REST /me 与 fuid 使用数字用户 ID；React Fiber 中还会混入站点、团队等
  // 字母数字对象 ID，不能因为它们更早出现就把“网站展示”等组件文案误认成用户。
  const best = normalized.find((candidate) => /^\d+$/.test(candidate.id) && candidate.email)
    || normalized.find((candidate) => /^\d+$/.test(candidate.id))
    || normalized.find((candidate) => candidate.id && candidate.email)
    || normalized[0];
  if (!best && !urlUserId) return null;
  return {
    id: best?.id || urlUserId,
    email: best?.email || "",
    handle: best?.handle || best?.email || "Figma 用户",
  };
}
