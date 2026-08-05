/**
 * [INPUT]: 依赖 node:test/assert 与 cookies 的多账号解析、活性探测与 CDP 回退读写
 * [OUTPUT]: 提供多账号 Cookie 解析/URL 解码/fuid 钉选、活性探测证据边界、受限 Chrome Cookie 回退与整站清空的回归验证
 * [POS]: figma-session Cookie 域的安全网，锁定登录凭据解析与“只有明确证据才判死”的探测语义
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import assert from "node:assert/strict";
import test from "node:test";
import { extractPersistedAuthCookie, parseAuthCookieInput, probeFigmaAuthCookie, readFigmaCookies, setFigmaAuthCookie } from "./cookies.mjs";

// 测试身份一律使用合成数据，禁止写入真实 handle / 生产 ID。
const USER_A = { id: "1000000000000000001", email: "export@example.com", handle: "export-user" };
const USER_B = { id: "1000000000000000002", email: "import@example.com", handle: "import-user" };

test("parseAuthCookieInput keeps multi-account map and pins preferred fuid", () => {
  const raw = JSON.stringify({
    "1502512693123344910": "figtkn.lexin",
    "775602373470390364": "figtkn.muqi",
  });
  const pinned = parseAuthCookieInput(raw, "775602373470390364");
  assert.equal(pinned.multiAccount, true);
  assert.equal(pinned.preferredMatched, true);
  assert.equal(pinned.fuid, "775602373470390364");
  assert.equal(pinned.authnValue, raw);
  assert.deepEqual(pinned.userIds.sort(), ["1502512693123344910", "775602373470390364"].sort());

  const encoded = parseAuthCookieInput(encodeURIComponent(raw), "775602373470390364");
  assert.equal(encoded.multiAccount, true);
  assert.equal(encoded.fuid, "775602373470390364");
  assert.equal(encoded.authnValue, raw);

  const single = parseAuthCookieInput("figtkn.only", "42");
  assert.equal(single.multiAccount, false);
  assert.equal(single.authnValue, "figtkn.only");
  assert.equal(single.fuid, "42");
});

test("extractPersistedAuthCookie normalizes multi-account authn values", () => {
  const raw = JSON.stringify({ "1": "figtkn.a", "2": "figtkn.b" });
  assert.equal(extractPersistedAuthCookie([{ name: "__Host-figma.authn", value: encodeURIComponent(raw) }]), raw);
  assert.equal(extractPersistedAuthCookie([{ name: "__Host-figma.authn", value: "figtkn.only" }]), "figtkn.only");
  assert.equal(extractPersistedAuthCookie([]), "");
});

test("setFigmaAuthCookie falls back to page CDP when context cookie management is unavailable", async () => {
  const calls = [];
  const session = {
    async send(method, params) {
      calls.push({ method, params });
      if (method === "Network.getCookies") {
        return { cookies: [{ name: "__Host-figma.authn", domain: "www.figma.com", path: "/" }, { name: "fuid", domain: ".figma.com", path: "/" }] };
      }
      if (method === "Network.setCookie") return { success: true };
      return {};
    },
    async detach() { calls.push({ method: "detach" }); },
  };
  const context = {
    async clearCookies() { throw new Error("Protocol error (Storage.clearCookies): Browser context management is not supported."); },
    async addCookies() { throw new Error("Protocol error (Storage.setCookies): Browser context management is not supported."); },
    async newCDPSession(page) { assert.equal(page, "page"); return session; },
  };

  const result = await setFigmaAuthCookie(context, "page", "secret");
  assert.equal(result.channel, "page");
  const methods = calls.map((call) => call.method);
  assert.equal(methods[0], "Network.enable");
  assert.equal(methods[1], "Network.getCookies");
  assert.ok(methods.includes("Network.deleteCookies"));
  assert.equal(methods.at(-3), "Network.enable");
  assert.equal(methods.at(-2), "Network.setCookie");
  assert.equal(methods.at(-1), "detach");
  const setCookie = calls.find((call) => call.method === "Network.setCookie");
  assert.equal(setCookie.params.name, "__Host-figma.authn");
  assert.equal(setCookie.params.url, "https://www.figma.com/");
  assert.equal(setCookie.params.path, "/");
});

test("setFigmaAuthCookie uses Playwright's URL-only cookie scope and clears the whole site jar", async () => {
  let receivedCookies = null;
  let clearCalls = 0;
  const context = {
    async clearCookies(filter) {
      clearCalls += 1;
      assert.equal(filter, undefined);
    },
    async addCookies(cookies) { receivedCookies = cookies; },
  };

  const result = await setFigmaAuthCookie(context, "page", JSON.stringify({
    "1502512693123344910": "figtkn.lexin",
    "775602373470390364": "figtkn.muqi",
  }), "775602373470390364");
  assert.equal(result.channel, "context");
  assert.equal(result.fuid, "775602373470390364");
  assert.equal(clearCalls, 1);
  assert.equal(receivedCookies.length, 2);
  assert.equal(receivedCookies[0].name, "__Host-figma.authn");
  assert.equal(receivedCookies[0].url, "https://www.figma.com/");
  assert.equal("path" in receivedCookies[0], false);
  assert.equal("domain" in receivedCookies[0], false);
  assert.equal(receivedCookies[1].name, "fuid");
  assert.equal(receivedCookies[1].value, "775602373470390364");
});

test("readFigmaCookies falls back to page CDP when context cookie reads are unavailable", async () => {
  const session = {
    async send(method) {
      if (method === "Network.getCookies") return { cookies: [{ name: "__Host-figma.authn", value: "secret" }] };
      return {};
    },
    async detach() {},
  };
  const context = {
    async cookies() { throw new Error("Protocol error (Storage.getCookies): Browser context management is not supported."); },
    async newCDPSession() { return session; },
  };

  assert.deepEqual(await readFigmaCookies(context, "page"), [{ name: "__Host-figma.authn", value: "secret" }]);
});

test("probeFigmaAuthCookie only declares death with explicit evidence", async () => {
  const sessionPayload = { meta: { users: [{ id: USER_A.id, email: USER_A.email, handle: USER_A.handle }] } };
  const respond = (status, payload) => async () => ({ ok: status >= 200 && status < 300, status, json: async () => payload });

  assert.equal(await probeFigmaAuthCookie("figtkn.alive", respond(200, sessionPayload)), "valid");
  assert.equal(await probeFigmaAuthCookie("figtkn.dead", respond(401, {})), "invalid");
  assert.equal(await probeFigmaAuthCookie("figtkn.dead", respond(200, { meta: {} })), "invalid");
  // bot 拦截 / 结构变化：拿不准就不下结论，交调用方按原有流程处理。
  assert.equal(await probeFigmaAuthCookie("figtkn.blocked", respond(403, {})), "unknown");
  assert.equal(await probeFigmaAuthCookie("figtkn.weird", respond(200, { hello: 1 })), "unknown");
  // 网络失败必须与“Cookie 已死”区分：离线不允许触发破坏性重置。
  assert.equal(await probeFigmaAuthCookie("figtkn.any", async () => { throw new TypeError("fetch failed"); }), "offline");
  assert.equal(await probeFigmaAuthCookie(""), "invalid");
});

test("probeFigmaAuthCookie sends multi-account JSON cookies URL-encoded", async () => {
  let sentCookieHeader = "";
  const fetchImpl = async (_url, options) => {
    sentCookieHeader = options.headers.cookie;
    return { ok: true, status: 200, json: async () => ({ meta: { users: [{ id: USER_A.id, email: USER_A.email, handle: USER_A.handle }] } }) };
  };
  const multiAccount = JSON.stringify({ [USER_A.id]: "figtkn.aaa", [USER_B.id]: "figtkn.bbb" });

  assert.equal(await probeFigmaAuthCookie(multiAccount, fetchImpl), "valid");
  assert.equal(sentCookieHeader, `__Host-figma.authn=${encodeURIComponent(multiAccount)}`);
});
