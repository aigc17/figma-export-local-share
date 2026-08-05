/**
 * [INPUT]: 依赖 node:test/assert 与 workspaces 的文件链接解析器、网页身份归一化及空间组装规则
 * [OUTPUT]: 提供多产品文件 URL 解析、多账号活跃用户判定、组织/团队空间折叠与 Token—网页登录身份匹配的回归验证
 * [POS]: figma-session 身份与空间规则层的安全网，锁定 DOM 链接到领域文件的稳定转换与“判定不了宁可未知”的身份语义
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import assert from "node:assert/strict";
import test from "node:test";
import { buildFigmaSpaces, buildFigmaWorkspaces, identitiesMatch, parseFigmaFileLink, parseFigmaSessionUsers, selectFigmaIdentity, selectSessionIdentity } from "./workspaces.mjs";

// 测试身份与组织一律使用合成数据，禁止写入真实 handle / 组织名 / 生产 ID。
const USER_A = { id: "1000000000000000001", email: "export@example.com", handle: "export-user" };
const USER_B = { id: "1000000000000000002", email: "import@example.com", handle: "import-user" };
const ORG_ID = "2000000000000000001";
const TEAM_PERSONAL = "3000000000000000001";
const TEAM_ORG = "3000000000000000002";

test("parseFigmaSessionUsers reads authoritative session users and rejects junk", () => {
  const users = parseFigmaSessionUsers({ meta: { users: [
    { id: USER_B.id, email: USER_B.email, handle: USER_B.handle },
    { id: USER_A.id, email: USER_A.email, handle: USER_A.handle },
    { id: "not-a-user", handle: "组件文案" },
  ] } });
  assert.deepEqual(users, [
    { id: USER_B.id, email: USER_B.email, handle: USER_B.handle },
    { id: USER_A.id, email: USER_A.email, handle: USER_A.handle },
  ]);
  assert.deepEqual(parseFigmaSessionUsers(null), []);
});

test("selectSessionIdentity never guesses the active user in multi-account sessions", () => {
  const users = [
    { id: USER_B.id, email: USER_B.email, handle: USER_B.handle },
    { id: USER_A.id, email: USER_A.email, handle: USER_A.handle },
  ];
  assert.equal(selectSessionIdentity(users, USER_A.id)?.handle, USER_A.handle);
  assert.equal(selectSessionIdentity(users, ""), null);
  assert.equal(selectSessionIdentity(users, "999"), null);
  assert.equal(selectSessionIdentity([users[0]], "")?.handle, USER_B.handle);
  assert.equal(selectSessionIdentity([], "42"), null);
});

test("buildFigmaWorkspaces prefers user.meta.teams as the plan-switcher source", () => {
  const payload = {
    session: { meta: {
      teams: [
        { id: TEAM_PERSONAL, name: "Personal Sandbox", org_id: null },
        { id: TEAM_ORG, name: "Org Design Team", org_id: ORG_ID },
        { id: "999", name: "Other Account Team", org_id: null },
      ],
      users: [USER_A, USER_B],
    } },
    user: { meta: {
      teams: [
        { id: TEAM_PERSONAL, name: "Personal Sandbox", org_id: null },
        { id: TEAM_ORG, name: "Org Design Team", org_id: ORG_ID },
      ],
      // 真实账号里 team_users 经常只有默认团队，不能再当唯一来源。
      team_users: [{ team_id: TEAM_PERSONAL, user_id: USER_A.id }],
    } },
  };
  const workspaces = buildFigmaWorkspaces(payload, USER_A.id);
  assert.deepEqual(workspaces.teams.map((team) => team.id).sort(), [TEAM_ORG, TEAM_PERSONAL].sort());
  assert.equal(workspaces.teams.some((team) => team.id === "999"), false);
});

test("buildFigmaSpaces collapses orgs and free teams like the Figma switcher", () => {
  const spaces = buildFigmaSpaces(
    [{ id: ORG_ID, name: "Lexin" }],
    [
      { id: TEAM_ORG, name: "Org Design Team", orgId: ORG_ID, planLabel: "" },
      { id: TEAM_PERSONAL, name: "libiaolai's team", orgId: "", planLabel: "starter" },
    ],
  );
  assert.deepEqual(spaces.map((space) => space.id), [`org:${ORG_ID}`, `team:${TEAM_PERSONAL}`]);
  assert.equal(spaces[0].badge, "Org");
  assert.equal(spaces[0].teamIds[0], TEAM_ORG);
  assert.equal(spaces[1].badge, "Free");
});

test("buildFigmaWorkspaces merges /api/orgs teams when user.meta.teams only has the free team", () => {
  // 真实 Org 账号：user.meta.teams 只有默认 Starter team，组织团队在 /api/orgs/{id}/teams。
  const payload = {
    session: { meta: {
      teams: [
        { id: TEAM_PERSONAL, name: "libiaolai's team", org_id: null },
        { id: "999", name: "Other Account Team", org_id: null },
      ],
      orgs: [{ id: ORG_ID, name: "Lexin" }],
      org_users: [{ org_id: ORG_ID, user_id: USER_A.id }],
      users: [USER_A, USER_B],
    } },
    user: { meta: {
      teams: [{ id: TEAM_PERSONAL, name: "libiaolai's team", org_id: null }],
      team_users: [{ team_id: TEAM_PERSONAL, user_id: USER_A.id }],
    } },
    orgTeams: [
      { id: TEAM_ORG, name: "LX UED", org_id: ORG_ID, subscription: "ok" },
      { id: "1502138943836359766", name: "平台（C端）", org_id: ORG_ID, subscription: "ok" },
    ],
  };
  const workspaces = buildFigmaWorkspaces(payload, USER_A.id);
  assert.deepEqual(workspaces.orgs, [{ id: ORG_ID, name: "Lexin" }]);
  assert.equal(workspaces.teams.some((team) => team.id === TEAM_PERSONAL && !team.orgId), true);
  assert.equal(workspaces.teams.some((team) => team.id === TEAM_ORG && team.orgId === ORG_ID), true);
  assert.equal(workspaces.teams.some((team) => team.id === "1502138943836359766" && team.orgId === ORG_ID), true);
  assert.equal(workspaces.teams.some((team) => team.id === "999"), false);
  const orgSpace = workspaces.spaces.find((space) => space.id === `org:${ORG_ID}`);
  assert.ok(orgSpace);
  assert.deepEqual(orgSpace.teamIds.sort(), [TEAM_ORG, "1502138943836359766"].sort());
});

test("buildFigmaWorkspaces merges session/user state and filters by the active user", () => {
  const payload = {
    session: { meta: {
      teams: [
        { id: TEAM_PERSONAL, name: "Personal Sandbox", org_id: null },
        { id: TEAM_ORG, name: "Org Design Team", org_id: ORG_ID },
      ],
      orgs: [{ id: ORG_ID, name: "Demo Org" }],
      org_users: [{ org_id: ORG_ID, user_id: USER_A.id }],
      users: [USER_A, USER_B],
    } },
    user: { meta: { team_users: [
      { team_id: TEAM_PERSONAL, user_id: USER_B.id },
      { team_id: TEAM_ORG, user_id: USER_A.id },
      { team_id: "901" },
    ] } },
  };
  const importSide = buildFigmaWorkspaces(payload, USER_B.id);
  assert.deepEqual(importSide.orgs, []);
  assert.equal(importSide.teams.some((team) => team.id === TEAM_PERSONAL), true);
  assert.equal(importSide.teams.some((team) => team.id === "901"), true);
  const exportSide = buildFigmaWorkspaces(payload, USER_A.id);
  assert.deepEqual(exportSide.orgs, [{ id: ORG_ID, name: "Demo Org" }]);
  assert.equal(exportSide.teams.some((team) => team.id === TEAM_ORG && team.orgId === ORG_ID), true);
  assert.ok(exportSide.spaces.some((space) => space.id === `org:${ORG_ID}`));
  assert.deepEqual(buildFigmaWorkspaces(null, ""), { activeUserId: "", orgs: [], teams: [], spaces: [] });
});

test("buildFigmaWorkspaces falls back to session.teams only for single-account sessions", () => {
  const payload = {
    session: { meta: {
      teams: [
        { id: TEAM_PERSONAL, name: "Personal Sandbox", org_id: null },
        { id: TEAM_ORG, name: "Org Design Team", org_id: ORG_ID },
      ],
      users: [USER_A],
    } },
    user: { meta: { team_users: [], teams: [] } },
  };
  const workspaces = buildFigmaWorkspaces(payload, USER_A.id);
  assert.deepEqual(workspaces.teams.map((team) => team.id).sort(), [TEAM_ORG, TEAM_PERSONAL].sort());
  assert.ok(workspaces.spaces.length >= 1);
});

test("parseFigmaFileLink normalizes Figma product routes", () => {
  assert.deepEqual(parseFigmaFileLink("/design/abc/%E8%AE%BE%E8%AE%A1%E7%B3%BB%E7%BB%9F"), {
    key: "abc",
    name: "设计系统",
    editorType: "figma",
  });
  assert.deepEqual(parseFigmaFileLink("https://www.figma.com/board/jam-key/Flow", "流程图"), {
    key: "jam-key",
    name: "流程图",
    editorType: "figjam",
  });
  assert.deepEqual(parseFigmaFileLink("https://www.figma.com/slides/deck-key/Quarterly-review", "季度复盘"), {
    key: "deck-key",
    name: "季度复盘",
    editorType: "slides",
  });
  assert.equal(parseFigmaFileLink("/files/drafts"), null);
});

test("selectFigmaIdentity prefers a complete web identity and matches token identity", () => {
  const identity = selectFigmaIdentity([
    { id: "42" },
    { id: 42, email: "member@example.com", handle: "Member" },
  ], "https://www.figma.com/files?fuid=42");
  assert.deepEqual(identity, { id: "42", email: "member@example.com", handle: "Member" });
  assert.equal(identitiesMatch(identity, { id: "42", email: "other@example.com" }), true);
  assert.equal(identitiesMatch(identity, { id: "99", email: "member@example.com" }), false);
});

test("selectFigmaIdentity ignores non-user component ids before a numeric fuid", () => {
  const identity = selectFigmaIdentity([
    { id: "UnFWl5udgVSzgYamOA2hiE", handle: "网站展示" },
    { id: USER_A.id },
  ]);

  assert.deepEqual(identity, { id: USER_A.id, email: "", handle: "Figma 用户" });
  assert.equal(identitiesMatch(identity, { id: USER_A.id, handle: USER_A.handle }), true);
});

test("selectFigmaIdentity treats the page fuid as authoritative", () => {
  const identity = selectFigmaIdentity(
    [{ id: "UnFWl5udgVSzgYamOA2hiE", handle: "网站展示" }],
    `https://www.figma.com/files/plan/recents?fuid=${USER_A.id}`,
  );

  assert.deepEqual(identity, { id: USER_A.id, email: "", handle: "Figma 用户" });
});
