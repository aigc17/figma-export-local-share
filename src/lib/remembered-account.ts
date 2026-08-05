/**
 * [INPUT]: 依赖 browser localStorage 与 Figma 身份字段（id/handle/email）
 * [OUTPUT]: 对外提供本机最近一次 Chrome 登录账号的读写与清除
 * [POS]: lib 的浏览器侧轻量记忆层；不存 Token/Cookie，只记展示用身份，供登录前「继续已存 / 添加新账号」选择
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */

export interface RememberedChromeAccount {
  id: string;
  handle: string;
  email: string;
  savedAt: string;
}

const STORAGE_KEY = "figma-export-local.rememberedChromeAccount";

function normalizeIdentity(identity: { id?: string | null; handle?: string | null; email?: string | null } | null | undefined) {
  if (!identity) return null;
  const id = String(identity.id || "").trim();
  const handle = String(identity.handle || "").trim();
  const email = String(identity.email || "").trim();
  if (!id && !handle && !email) return null;
  return { id, handle, email };
}

export function readRememberedChromeAccount(): RememberedChromeAccount | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<RememberedChromeAccount>;
    const identity = normalizeIdentity(parsed);
    if (!identity) return null;
    return {
      ...identity,
      savedAt: String(parsed.savedAt || ""),
    };
  } catch {
    return null;
  }
}

export function writeRememberedChromeAccount(identity: { id?: string | null; handle?: string | null; email?: string | null } | null | undefined) {
  const next = normalizeIdentity(identity);
  if (!next) return;
  try {
    const payload: RememberedChromeAccount = {
      ...next,
      savedAt: new Date().toISOString(),
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // localStorage 不可用时静默忽略，登录主路径不受影响。
  }
}

export function clearRememberedChromeAccount() {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}
