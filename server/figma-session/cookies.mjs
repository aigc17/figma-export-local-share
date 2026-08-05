/**
 * [INPUT]: 依赖 fetch 全局与 workspaces 的 parseFigmaSessionUsers（会话用户判定），接收 Playwright 上下文/页面与 Auth Cookie 原文
 * [OUTPUT]: 对外提供 parseAuthCookieInput、probeFigmaAuthCookie、extractPersistedAuthCookie、setFigmaAuthCookie、readFigmaCookies
 * [POS]: figma-session 的 Cookie 域：解析多账号 JSON/fuid 钉选、无损活性探测、受限 Chrome 的 CDP 回退读写
 *
 * [自指声明]
 * 1. 一旦我被更新，必须更新本文件 Header
 * 2. 影响外部接口则更新所属 CLAUDE.md
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import { parseFigmaSessionUsers } from "./workspaces.mjs";

function isCookieContextUnsupported(error) {
  return /Browser context management is not supported|Storage\.(?:set|get|clear)Cookies/i.test(error?.message || "");
}

/**
 * 解析 Auth Cookie：
 * - 单账号：纯 token 字符串
 * - 多账号：JSON 映射 { "<userId>": "figtkn...." }（DevTools 里常见）
 * 多账号时必须再写 fuid，否则 Figma 常默认落到 map 里的第一个（例如 Lexin）。
 */
export function parseAuthCookieInput(raw, preferredUserId = "") {
  let value = String(raw || "").trim();
  const preferred = String(preferredUserId || "").trim();
  if (!value) {
    return {
      authnValue: "",
      fuid: "",
      userIds: [],
      multiAccount: false,
      preferredMatched: false,
    };
  }

  // 有时用户整段复制成 cookie 行：__Host-figma.authn=...
  value = value.replace(/^__Host-figma\.authn\s*=\s*/i, "").trim();
  // DevTools / 旧配置可能是 URL 编码的多账号 JSON：%7B%22userId%22%3A...
  if (/%7B|%22|%3A/i.test(value) && !value.startsWith("{") && !value.startsWith("figtkn.")) {
    try {
      value = decodeURIComponent(value);
    } catch {
      // 保持原值
    }
  }

  let map = null;
  if (value.startsWith("{")) {
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const entries = Object.entries(parsed)
          .map(([id, token]) => [String(id).trim(), String(token || "").trim()])
          .filter(([id, token]) => /^\d+$/.test(id) && token);
        if (entries.length > 0) map = Object.fromEntries(entries);
      }
    } catch {
      // 不是合法 JSON，按单 token 处理
    }
  }

  if (!map) {
    return {
      authnValue: value,
      fuid: /^\d+$/.test(preferred) ? preferred : "",
      userIds: /^\d+$/.test(preferred) ? [preferred] : [],
      multiAccount: false,
      preferredMatched: Boolean(preferred),
    };
  }

  const userIds = Object.keys(map);
  const preferredMatched = Boolean(preferred && map[preferred]);
  const fuid = preferredMatched
    ? preferred
    : (userIds.length === 1 ? userIds[0] : "");
  // 多账号会话保留完整 map，让 Figma 仍能切换；活跃账号靠 fuid 钉住。
  return {
    authnValue: JSON.stringify(map),
    fuid,
    userIds,
    multiAccount: userIds.length > 1,
    preferredMatched,
  };
}

/**
 * 无损探测 Auth Cookie 活性：不动任何浏览器状态，直接以 Cookie 头询问权威会话接口。
 * 返回 "valid" | "invalid" | "offline" | "unknown"；只有拿到明确证据才下结论，
 * 拿不准（bot 拦截、结构变化）返回 unknown 交调用方按原有破坏性流程处理。
 */
export async function probeFigmaAuthCookie(authCookie, fetchImpl = globalThis.fetch) {
  const parsed = parseAuthCookieInput(authCookie);
  if (!parsed.authnValue) return "invalid";
  // Figma 自身以 URL 编码形态存放多账号 JSON Cookie；HTTP 头里也必须编码。
  const cookieValue = parsed.authnValue.startsWith("{")
    ? encodeURIComponent(parsed.authnValue)
    : parsed.authnValue;
  let response;
  try {
    response = await fetchImpl("https://www.figma.com/api/session/state", {
      headers: { cookie: `__Host-figma.authn=${cookieValue}` },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return "offline";
  }
  if (response.status === 401) return "invalid";
  if (!response.ok) return "unknown";
  const payload = await response.json().catch(() => null);
  if (!payload || typeof payload !== "object" || !("meta" in payload)) return "unknown";
  return parseFigmaSessionUsers(payload).length > 0 ? "valid" : "invalid";
}

/** 从浏览器 Cookie jar 抽出可持久化到项目本地的 Auth Cookie 值。 */
export function extractPersistedAuthCookie(cookies = []) {
  const list = Array.isArray(cookies) ? cookies : [];
  const authn = list.find((cookie) => cookie?.name === "__Host-figma.authn" && cookie.value)?.value || "";
  if (!authn) return "";
  // 统一成可再次 parse 的明文（多账号 JSON 或单 token），不要存 URL 编码形态。
  const parsed = parseAuthCookieInput(authn);
  return parsed.authnValue || authn;
}

export async function setFigmaAuthCookie(context, page, cookieValue, preferredUserId = "") {
  const parsed = parseAuthCookieInput(cookieValue, preferredUserId);
  if (!parsed.authnValue) throw new Error("请填写 __Host-figma.authn Auth Cookie");

  const authnCookie = {
    name: "__Host-figma.authn",
    value: parsed.authnValue,
    url: "https://www.figma.com/",
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
  };
  const fuidCookie = parsed.fuid
    ? {
        name: "fuid",
        value: parsed.fuid,
        url: "https://www.figma.com/",
        httpOnly: false,
        secure: true,
        sameSite: "Lax",
      }
    : null;

  // 换号时必须清掉整站 Cookie。只清 authn/fuid 时，figma.session 等残留仍会把
  // 身份识别钉在上一个账号上，表现为“粘贴了 B 的 Cookie，界面还是 A”。
  try {
    await context.clearCookies();
  } catch (error) {
    if (!isCookieContextUnsupported(error)) throw error;
    const cleanupSession = await context.newCDPSession(page);
    try {
      await cleanupSession.send("Network.enable");
      const existing = await cleanupSession.send("Network.getCookies", { urls: [authnCookie.url] });
      for (const cookie of existing.cookies || []) {
        await cleanupSession.send("Network.deleteCookies", {
          name: cookie.name,
          url: authnCookie.url,
          domain: cookie.domain,
          path: cookie.path || "/",
        });
      }
      // 再按常见域名补刀，避免 getCookies 漏掉 Host-only Cookie。
      for (const name of ["__Host-figma.authn", "fuid", "figma.session", "figma.auth_id"]) {
        await cleanupSession.send("Network.deleteCookies", { name, url: authnCookie.url });
        await cleanupSession.send("Network.deleteCookies", { name, domain: "www.figma.com", path: "/" });
        await cleanupSession.send("Network.deleteCookies", { name, domain: ".figma.com", path: "/" });
      }
    } finally {
      await cleanupSession.detach().catch(() => {});
    }
  }
  try {
    // Playwright 的上下文 Cookie 接口要求 url 与 domain/path 两种作用域格式二选一。
    await context.addCookies(fuidCookie ? [authnCookie, fuidCookie] : [authnCookie]);
    return { channel: "context", ...parsed };
  } catch (error) {
    if (!isCookieContextUnsupported(error)) throw error;
  }

  const session = await context.newCDPSession(page);
  try {
    await session.send("Network.enable");
    const authnResult = await session.send("Network.setCookie", { ...authnCookie, path: "/" });
    if (authnResult?.success === false) throw new Error("浏览器拒绝写入 Figma Auth Cookie");
    if (fuidCookie) {
      const fuidResult = await session.send("Network.setCookie", {
        name: "fuid",
        value: fuidCookie.value,
        url: "https://www.figma.com/",
        path: "/",
        secure: true,
        httpOnly: false,
        sameSite: "Lax",
      });
      if (fuidResult?.success === false) throw new Error("浏览器拒绝写入 Figma fuid Cookie");
    }
    return { channel: "page", ...parsed };
  } finally {
    await session.detach().catch(() => {});
  }
}

export async function readFigmaCookies(context, page) {
  try {
    return await context.cookies("https://www.figma.com");
  } catch (error) {
    if (!isCookieContextUnsupported(error)) throw error;
  }

  const session = await context.newCDPSession(page);
  try {
    await session.send("Network.enable");
    const result = await session.send("Network.getCookies", { urls: ["https://www.figma.com/"] });
    return result.cookies || [];
  } finally {
    await session.detach().catch(() => {});
  }
}
