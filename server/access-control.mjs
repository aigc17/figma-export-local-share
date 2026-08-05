/**
 * [INPUT]: 依赖配置中的 Figma Token、官方身份验证函数与清单缓存归属元数据
 * [OUTPUT]: 对外提供启动自动校验、无破坏凭据复验、显式换号验证、锁定状态与敏感 API 门禁
 * [POS]: server 的轻量访问边界，只在当前 Token 身份与缓存 owner 一致后允许读取公司数据
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
export class AccessController {
  #getAccessToken;
  #getCacheState;
  #resetAccountCaches;
  #validateIdentity;
  #state = {
    status: "checking",
    reason: "正在验证本机保存的 Figma 身份",
    identity: null,
  };

  constructor({ getAccessToken, getCacheState, resetAccountCaches, validateIdentity }) {
    this.#getAccessToken = getAccessToken;
    this.#getCacheState = getCacheState;
    this.#resetAccountCaches = resetAccountCaches;
    this.#validateIdentity = validateIdentity;
  }

  getStatus() {
    return { ...this.#state };
  }

  getIdentity() {
    return this.#state.status === "unlocked" ? this.#state.identity : null;
  }

  lock(reason = "请验证 Figma 身份后继续") {
    this.#state = { status: "locked", reason, identity: null };
    return this.getStatus();
  }

  async initialize() {
    return this.#verify({ resetMismatch: false });
  }

  async verifyForEntry() {
    return this.#verify({ resetMismatch: true });
  }

  async verifySavedIdentity() {
    return this.#verify({ resetMismatch: false });
  }

  requireUnlocked() {
    if (this.#state.status !== "unlocked") {
      const error = new Error(this.#state.reason || "请先验证 Figma 身份");
      error.status = 423;
      throw error;
    }
    return this.#state.identity;
  }

  async #verify({ resetMismatch }) {
    this.#state = { status: "checking", reason: "正在验证本机保存的 Figma 身份", identity: null };
    try {
      const identity = await this.#validateIdentity(this.#getAccessToken());
      const cache = this.#getCacheState();
      const hasLegacyData = !cache.ownerId && (cache.teams.length > 0 || cache.projects.length > 0);
      const ownerMismatch = Boolean(cache.ownerId && cache.ownerId !== identity.id);

      if (hasLegacyData || ownerMismatch) {
        if (!resetMismatch) {
          const reason = ownerMismatch
            ? "当前 Token 与本机缓存所属账号不一致，请重新验证后同步"
            : "旧版缓存尚未绑定账号，请重新验证后同步";
          return this.lock(reason);
        }
        await this.#resetAccountCaches();
      }

      this.#state = {
        status: "unlocked",
        reason: "身份验证通过",
        identity,
      };
      return this.getStatus();
    } catch (error) {
      return this.lock(error?.message || "Figma 身份验证失败");
    }
  }
}
