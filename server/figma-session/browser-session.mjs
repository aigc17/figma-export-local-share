/**
 * [INPUT]: 依赖 Playwright 调用系统 Google Chrome 的持久化上下文、cookies 的 Cookie 读写/探测（引用自 ./cookies.mjs [POS]: Cookie 域）、workspaces 的身份/空间规则（引用自 ./workspaces.mjs [POS]: 身份纯规则层）、page-discovery 的页面发现（引用自 ./page-discovery.mjs [POS]: 页面级发现层）与 .auth/source-profile 专用档案
 * [OUTPUT]: 对外提供 BrowserSession（多账号 Cookie JSON + fuid 钉选、登录成功回写本地 authCookie、generation 保护 openLogin/复验竞态、空间发现合并并发请求并对页面暂未就绪做短重试、reset 删 Profile、syncAuthCookie 回写最新凭据）
 * [POS]: figma-session 的会话生命周期编排：换号与清除后不得复活旧账号会话；Cookie 先探测后销毁，过期/离线时保留 Profile 并回退复验
 *
 * [自指声明]
 * 1. 一旦我被更新，必须更新本文件 Header
 * 2. 若 cookies/workspaces/page-discovery 的 POS 变化，需检查本文件 INPUT 是否仍准确
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import path from "node:path";
import fs from "node:fs";
import { chromium } from "@playwright/test";
import { extractPersistedAuthCookie, parseAuthCookieInput, probeFigmaAuthCookie, readFigmaCookies, setFigmaAuthCookie } from "./cookies.mjs";
import { buildFigmaSpaces, buildFigmaWorkspaces, parseFigmaSessionUsers, selectFigmaIdentity, selectSessionIdentity } from "./workspaces.mjs";
import { discoverTeamsFromDom, extractPlanId } from "./page-discovery.mjs";
import { discoverDraftsOnPage, discoverSharedFilesOnPage } from "./file-sources.mjs";

export class BrowserSession {
  #context = null;
  #status = "disconnected";
  #message = "尚未连接 Figma（使用系统 Google Chrome）";
  #method = null;
  #identity = null;
  #profileDirectory;
  #accountLabel;
  #onAuthCookie;
  // 启动自动复验与用户手动登录会并发；用代数作废旧操作，避免旧 close 杀掉新窗口。
  #generation = 0;
  #contextGeneration = 0;
  #intentionalClose = false;
  // 自动恢复和用户点击进入可能同时触发；共用一次发现，避免两个流程互相导航同一页。
  #workspaceDiscoveryPromise = null;

  constructor({
    profileDirectory = path.resolve(".auth/source-profile"),
    accountLabel = "Figma 账号",
    onAuthCookie = null,
  } = {}) {
    this.#profileDirectory = profileDirectory;
    this.#accountLabel = accountLabel;
    this.#onAuthCookie = typeof onAuthCookie === "function" ? onAuthCookie : null;
    this.#message = `${accountLabel}尚未连接（使用系统 Google Chrome）`;
  }

  #beginOperation() {
    this.#generation += 1;
    return this.#generation;
  }

  #isCurrentOperation(generation) {
    return generation === this.#generation;
  }

  #claimContext(generation) {
    // 仅当前操作可接管窗口所有权；旧 generation 绝不能把新窗口“认领”回去。
    if (this.#context && this.#isCurrentOperation(generation)) {
      this.#contextGeneration = generation;
    }
  }

  async #persistAuthCookieFromBrowser(page = null) {
    if (!this.#onAuthCookie || !this.#context) return "";
    try {
      const target = page && !page.isClosed?.() ? page : this.#figmaPage();
      const cookies = await readFigmaCookies(this.#context, target || this.#context.pages()[0]).catch(() => []);
      const value = extractPersistedAuthCookie(cookies);
      if (!value) return "";
      await this.#onAuthCookie(value);
      return value;
    } catch {
      return "";
    }
  }

  getStatus() {
    return { status: this.#status, message: this.#message, method: this.#method, identity: this.#identity };
  }

  requireIdentity() {
    if (this.#status !== "connected" || !this.#identity) {
      const error = new Error(this.#message || "请先连接 Figma 网页账号");
      error.status = 423;
      throw error;
    }
    return this.#identity;
  }

  async initialize(savedAuthCookie = "", preferredUserId = "") {
    const generation = this.#beginOperation();
    const cookieValue = String(savedAuthCookie || "").trim();
    // 显式保存的 Cookie 是该账号域的权威凭据；不能让 Profile 中可能残留的另一账号
    // 会话抢先通过复验，否则 B Cookie 已配置却仍可能恢复成 A。
    if (cookieValue) {
      try {
        return await this.#loginWithCookieInternal(cookieValue, preferredUserId, generation);
      } catch (error) {
        // 用户已点“登录 Figma”接管会话时，不要用启动复验的失败状态覆盖新窗口。
        if (!this.#isCurrentOperation(generation)) return this.getStatus();
        // 保存的 Cookie 副本可能比 Profile 里的活会话更旧（Figma 会轮换 token）。
        // Cookie 验证失败但 Profile 尚存（探测在销毁前拦下）时，回退 Profile 复验，
        // 而不是直接判死；离线时 Profile 复验同样打不开，跳过以免空耗数分钟超时。
        if (error?.code !== "OFFLINE" && fs.existsSync(this.#profileDirectory)) {
          return this.#verifyProfileLogin(generation, error);
        }
        this.#status = "error";
        this.#message = error instanceof Error
          ? error.message
          : "已保存的 Auth Cookie 无法自动恢复，请重新登录";
        this.#identity = null;
        return this.getStatus();
      }
    }
    if (!fs.existsSync(this.#profileDirectory)) return this.getStatus();
    return this.#verifyProfileLogin(generation, null);
  }

  /** 用持久 Profile 里的会话做启动复验；cookieError 非空表示这是 Cookie 失败后的回退路径。 */
  async #verifyProfileLogin(generation, cookieError = null) {
    if (!this.#isCurrentOperation(generation)) return this.getStatus();
    this.#status = "connecting";
    this.#message = "正在自动验证已保存的 Figma 登录";
    this.#method = "chrome";
    try {
      const page = await this.getAuthenticatedPage();
      if (!this.#isCurrentOperation(generation)) return this.getStatus();
      await this.#gotoFiles(page);
      if (!this.#isCurrentOperation(generation)) return this.getStatus();
      if (/\/(?:login|signup)(?:\/|\?|$)/.test(page.url())) throw new Error("已保存的 Figma 登录已过期");
      this.#identity = await this.#readIdentity(page);
      if (!this.#isCurrentOperation(generation)) return this.getStatus();
      this.#status = "connected";
      this.#message = `${this.#accountLabel} ${this.#identity.handle} 的网页登录已自动验证`;
      // Profile 会话有效：立即把最新 authn 回写本地，替换掉可能已过期的旧副本。
      await this.#persistAuthCookieFromBrowser(page);
    } catch (error) {
      if (!this.#isCurrentOperation(generation)) return this.getStatus();
      // 仅为启动复验而打开的无效/过期 Profile 不应留下 about:blank 窗口；
      // 用户手动登录窗口由 openLogin 另开，启动失败不得误报“登录窗口已关闭”。
      await this.#closeInternal(generation, {
        message: cookieError?.message
          || (error instanceof Error ? error.message : "已保存的 Figma 登录无法恢复"),
      });
    }
    return this.getStatus();
  }

  /** 把专用 Chrome 中最新的 authn Cookie 回写本地配置；长会话中 Figma 会轮换 token。 */
  async syncAuthCookie() {
    return this.#persistAuthCookieFromBrowser();
  }

  async close(options = {}) {
    const generation = this.#beginOperation();
    await this.#closeInternal(generation, {
      message: typeof options.message === "string" && options.message.trim()
        ? options.message.trim()
        : "登录窗口已关闭",
    });
  }

  async #closeInternal(generation, { message = "登录窗口已关闭" } = {}) {
    const context = this.#context;
    // 当前操作可关掉自己或更旧的窗口；过期操作只能关自己曾拥有的窗口，绝不能动更新的 Chrome。
    const canCloseBrowser = Boolean(context) && (
      this.#contextGeneration === generation
      || (this.#isCurrentOperation(generation) && this.#contextGeneration <= generation)
    );
    if (canCloseBrowser) {
      this.#context = null;
      // close 事件可能在 await 返回后才到；用代数标记“程序主动关”，避免覆盖真实错误文案。
      this.#intentionalClose = true;
      const closingGeneration = generation;
      try {
        await context.close().catch(() => {});
      } finally {
        // 仅当没有更新的操作接管时才清标记。
        if (this.#generation === closingGeneration) this.#intentionalClose = false;
      }
    }
    // 状态只允许当前操作写入，避免启动复验失败把“请在 Chrome 中登录”盖成“登录窗口已关闭”。
    if (!this.#isCurrentOperation(generation)) return;
    this.#status = "disconnected";
    this.#message = message;
    this.#method = null;
    this.#identity = null;
  }

  /** 关掉专用 Chrome 并删除持久 Profile，保证换号/清除本机数据后不会复活旧账号。 */
  async reset() {
    const generation = this.#beginOperation();
    return this.#resetInternal(generation);
  }

  async #resetInternal(generation) {
    await this.#closeInternal(generation, {
      message: `${this.#accountLabel}已断开，请重新连接`,
    });
    if (!this.#isCurrentOperation(generation)) return this.getStatus();
    fs.rmSync(this.#profileDirectory, { recursive: true, force: true });
    if (!this.#isCurrentOperation(generation)) return this.getStatus();
    this.#status = "disconnected";
    this.#message = `${this.#accountLabel}已断开，请重新连接`;
    this.#method = null;
    this.#identity = null;
    return this.getStatus();
  }

  async #ensureContext(generation = this.#generation) {
    if (!this.#isCurrentOperation(generation)) {
      throw new Error("登录操作已取消");
    }
    if (this.#context) {
      if (this.#contextGeneration > generation) {
        throw new Error("登录操作已取消");
      }
      return this.#context;
    }
    try {
      const context = await chromium.launchPersistentContext(this.#profileDirectory, {
        channel: "chrome",
        headless: false,
        viewport: null,
        args: ["--disable-features=ExternalProtocolDialog"],
      });
      if (!this.#isCurrentOperation(generation)) {
        await context.close().catch(() => {});
        throw new Error("登录操作已取消");
      }
      this.#context = context;
      this.#contextGeneration = generation;
      const launchedGeneration = generation;
      context.on("close", () => {
        // 只处理“当前仍挂着的这扇窗”；程序主动 close 会先摘掉 #context。
        if (this.#context === context) this.#context = null;
        if (this.#intentionalClose) return;
        if (this.#contextGeneration !== launchedGeneration) return;
        if (this.#status === "connected" || this.#status === "connecting") {
          // 用户手动关掉专用 Chrome 时才提示窗口关闭；程序主动 close 走 #closeInternal。
          this.#status = "disconnected";
          this.#message = "登录窗口已关闭，请重新打开登录";
          this.#identity = null;
        }
      });
    } catch (error) {
      if (/登录操作已取消/.test(error?.message || "")) throw error;
      if (/SingletonLock|process_singleton|正在现有的浏览器会话中打开|existing browser session/i.test(error?.message || "")) {
        throw new Error(`${this.#accountLabel}专用 Chrome 仍被另一个进程占用，请关闭旧窗口后重新连接`);
      }
      if (/launchPersistentContext|Browser logs/i.test(error?.message || "")) {
        throw new Error(`无法自动恢复${this.#accountLabel}专用 Chrome，请重新打开登录窗口`);
      }
      throw error;
    }
    return this.#context;
  }

  async #newStablePage(generation = this.#generation) {
    const context = await this.#ensureContext(generation);
    return context.newPage();
  }

  async #gotoFiles(page) {
    let lastError = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await page.goto("https://www.figma.com/files", { waitUntil: "domcontentloaded", timeout: 120000 });
        return;
      } catch (error) {
        lastError = error;
        if (attempt < 2) await page.waitForTimeout(800 * (attempt + 1));
      }
    }
    if (/ERR_ABORTED/i.test(lastError?.message || "")) {
      const error = new Error("Figma 文件页打开被中断，请保持专用 Chrome 窗口开启后重试");
      error.cause = lastError;
      throw error;
    }
    throw lastError;
  }

  async openLogin({ replace = false } = {}) {
    // 用户主动登录必须作废启动复验/旧 Cookie 恢复，避免它们 close 掉刚弹的窗口。
    const generation = this.#beginOperation();
    // replace=true：用户主动换号。必须先清 Profile，否则会直接复用旧账号会话。
    if (replace) await this.#resetInternal(generation);

    if (!this.#isCurrentOperation(generation)) return this.getStatus();
    this.#status = "connecting";
    this.#method = "chrome";
    this.#message = `请在弹出的 Google Chrome 中登录 ${this.#accountLabel}`;
    try {
      if (this.#context && !replace) {
        this.#claimContext(generation);
        const page = this.#context.pages()[0] || (await this.#context.newPage());
        await page.bringToFront();
        if (!page.url().startsWith("https://www.figma.com/")) {
          await page.goto("https://www.figma.com/files", { waitUntil: "commit", timeout: 120000 });
        }
        if (!this.#isCurrentOperation(generation)) return this.getStatus();
        void this.#watchForLogin(page, generation);
        return this.getStatus();
      }

      await this.#ensureContext(generation);
      if (!this.#isCurrentOperation(generation)) return this.getStatus();

      const page = this.#context.pages()[0] || (await this.#context.newPage());
      await page.goto("https://www.figma.com/files", { waitUntil: "commit", timeout: 120000 });
      if (!this.#isCurrentOperation(generation)) return this.getStatus();

      void this.#watchForLogin(page, generation);
      return this.getStatus();
    } catch (error) {
      if (!this.#isCurrentOperation(generation)) return this.getStatus();
      this.#status = "error";
      this.#message = error instanceof Error ? error.message : "无法打开登录窗口";
      return this.getStatus();
    }
  }

  async loginWithCookie(authCookie, preferredUserId = "") {
    const generation = this.#beginOperation();
    return this.#loginWithCookieInternal(authCookie, preferredUserId, generation);
  }

  async #loginWithCookieInternal(authCookie, preferredUserId = "", generation = this.#generation) {
    const cookieValue = String(authCookie || "").trim();
    if (!cookieValue) throw new Error("请填写 __Host-figma.authn Auth Cookie");
    const preferred = String(preferredUserId || "").trim();
    const preview = parseAuthCookieInput(cookieValue, preferred);
    if (preview.multiAccount && preferred && !preview.preferredMatched) {
      throw new Error(
        `Auth Cookie 含多个账号（${preview.userIds.join("、")}），但不包含 Token 对应的用户 ${preferred}。请粘贴该账号的 Cookie，或先切换浏览器登录后再复制。`,
      );
    }

    // 先无损探测 Cookie 活性：过期 Cookie 不应先销毁可能仍健康的专用 Chrome Profile。
    // 探测发生在任何状态变更之前，此处抛错不触碰现有会话（先验伤，后动刀）。
    const probe = await probeFigmaAuthCookie(cookieValue);
    if (!this.#isCurrentOperation(generation)) return this.getStatus();
    if (probe === "invalid") {
      const invalidError = new Error("Auth Cookie 无效或已过期；已保留现有登录状态，请重新复制后再试");
      invalidError.status = 401;
      throw invalidError;
    }
    if (probe === "offline") {
      const offlineError = new Error("当前无法连接 Figma 验证 Auth Cookie（网络不可用），已保留现有登录状态，请恢复网络后重试");
      offlineError.status = 503;
      offlineError.code = "OFFLINE";
      throw offlineError;
    }

    // Cookie 是本次登录的唯一权威凭据：先清掉旧 Chrome/Profile，避免 A 会话盖住 B Cookie。
    await this.#resetInternal(generation);
    if (!this.#isCurrentOperation(generation)) return this.getStatus();
    this.#status = "connecting";
    this.#method = "cookie";
    this.#message = preview.multiAccount
      ? (preview.fuid
        ? `正在使用多账号 Auth Cookie 连接，并切换到用户 ${preview.fuid}`
        : "正在使用多账号 Auth Cookie 连接 Figma")
      : "正在使用 Auth Cookie 连接 Figma";
    try {
      const context = await this.#ensureContext(generation);
      if (!this.#isCurrentOperation(generation)) return this.getStatus();
      // 持久化 Chrome 的首个 about:blank 可能在启动后被浏览器自动回收。
      // Cookie 登录使用独立页面，也为不支持 Storage.setCookies 的 Chrome 提供页面级 CDP 回退。
      const page = await this.#newStablePage(generation);
      const applied = await setFigmaAuthCookie(context, page, cookieValue, preferred);
      if (!this.#isCurrentOperation(generation)) return this.getStatus();
      const filesUrl = applied.fuid
        ? `https://www.figma.com/files/recents?fuid=${encodeURIComponent(applied.fuid)}`
        : "https://www.figma.com/files";
      await page.goto(filesUrl, { waitUntil: "domcontentloaded", timeout: 120000 });
      if (!this.#isCurrentOperation(generation)) return this.getStatus();
      if (applied.fuid) {
        // 多账号会话再钉一次活跃用户，避免 residual 路由漂回第一个账号。
        await this.ensureActiveUser(applied.fuid).catch(() => false);
      }
      if (!this.#isCurrentOperation(generation)) return this.getStatus();
      const cookies = await readFigmaCookies(context, page);
      const authnCookie = cookies.find((cookie) => cookie.name === "__Host-figma.authn");
      const authenticated = Boolean(authnCookie?.value)
        && (authnCookie.value === applied.authnValue || authnCookie.value.includes("figtkn.") || authnCookie.value.startsWith("{") || authnCookie.value.includes("%7B"));
      if (!authenticated || /\/(?:login|signup)(?:\/|\?|$)/.test(page.url())) {
        throw new Error("Auth Cookie 无效或已过期");
      }

      this.#identity = await this.#readIdentity(page);
      if (!this.#isCurrentOperation(generation)) return this.getStatus();
      if (applied.fuid && this.#identity?.id && String(this.#identity.id) !== applied.fuid) {
        const switched = await this.ensureActiveUser(applied.fuid);
        if (switched) this.#identity = await this.#readIdentity(page);
      }
      if (!this.#isCurrentOperation(generation)) return this.getStatus();
      this.#status = "connected";
      if (applied.multiAccount && !applied.fuid) {
        this.#message = `${this.#accountLabel} ${this.#identity.handle} 已通过多账号 Cookie 连接；检测到 ${applied.userIds.length} 个账号，请用对应 Token 锁定目标账号，否则可能停在默认账号`;
      } else {
        this.#message = `${this.#accountLabel} ${this.#identity.handle} 已通过 Auth Cookie 自动验证`;
      }
      // 规范化后的明文 Cookie 再回写一次，避免本地继续存 URL 编码脏值。
      await this.#onAuthCookie?.(applied.authnValue);
      return this.getStatus();
    } catch (error) {
      if (!this.#isCurrentOperation(generation)) return this.getStatus();
      this.#status = "error";
      this.#message = error instanceof Error ? error.message : "Auth Cookie 连接失败";
      // 失败时不留下半套旧会话，避免界面继续显示上一个账号。
      // 注意：这里不再调用 close() 升代数，避免把并发中的手动登录窗口一并作废。
      await this.#closeInternal(generation, { message: this.#message });
      throw error;
    }
  }

  async #watchForLogin(page, generation = this.#generation) {
    try {
      const cookies = await readFigmaCookies(this.#context, page);
      if (!this.#isCurrentOperation(generation)) return;
      if (cookies.some((cookie) => cookie.name === "__Host-figma.authn")) {
        await this.#gotoFiles(page);
        if (!this.#isCurrentOperation(generation)) return;
        this.#identity = await this.#readIdentity(page);
        if (!this.#isCurrentOperation(generation)) return;
        this.#status = "connected";
        this.#message = `${this.#accountLabel} ${this.#identity.handle} 已连接，下次将自动复验`;
        // Chrome 交互登录成功后，把 authn 回写到项目本地，重启后不必再手贴 Cookie。
        await this.#persistAuthCookieFromBrowser(page);
        return;
      }
      await Promise.any([
        page
          .getByTestId("ProfileButton")
          .or(page.getByRole("button", { name: "All teams", exact: true }))
          .first()
          .waitFor({ timeout: 5 * 60 * 1000 }),
        page.waitForURL(/(?:\?|&)fuid=\d+/, { timeout: 5 * 60 * 1000, waitUntil: "commit" }),
      ]);
      if (!this.#isCurrentOperation(generation)) return;
      await this.#gotoFiles(page);
      if (!this.#isCurrentOperation(generation)) return;
      this.#identity = await this.#readIdentity(page);
      if (!this.#isCurrentOperation(generation)) return;
      this.#status = "connected";
      this.#message = `${this.#accountLabel} ${this.#identity.handle} 已连接，下次将自动复验`;
      await this.#persistAuthCookieFromBrowser(page);
    } catch {
      if (!this.#isCurrentOperation(generation)) return;
      if (this.#status === "connecting") {
        this.#status = "error";
        this.#message = "5 分钟内未检测到登录，可重新打开登录窗口";
      }
    }
  }

  async getAuthenticatedPage() {
    const generation = this.#generation;
    const context = await this.#ensureContext(generation);
    const page = context.pages().find((candidate) => !candidate.isClosed()) || await this.#newStablePage(generation);
    const cookies = await readFigmaCookies(context, page);
    if (!cookies.some((cookie) => cookie.name === "__Host-figma.authn")) {
      throw new Error("请先点击“登录 Figma”并在弹出的 Chrome 中完成登录");
    }
    if (this.#status !== "connected" && this.#isCurrentOperation(generation)) {
      this.#status = "connected";
      this.#message = "已从专用 Chrome 档案恢复 Figma 登录状态";
    }
    const figmaPage = this.#context?.pages().find((candidate) => !candidate.isClosed() && candidate.url().startsWith("https://www.figma.com/"));
    return figmaPage || this.#newStablePage(generation);
  }

  #figmaPage(preferredPage = null) {
    if (!this.#context) return null;
    if (preferredPage && !preferredPage.isClosed() && preferredPage.url().startsWith("https://www.figma.com/")) return preferredPage;
    return this.#context.pages().find((candidate) => !candidate.isClosed() && candidate.url().startsWith("https://www.figma.com/")) || null;
  }

  // figma.com/api/session/state 只认 authn 会话 Cookie，是不受 Profile 残留
  // fuid 污染的权威身份源。受限 Chrome 下上下文请求拿不到页面级写入的
  // Cookie，因此必须在真实 Figma 页面内 fetch；失败时返回空交调用方兜底。
  async #fetchSessionUsers(page) {
    if (!page) return [];
    try {
      const payload = await page.evaluate(async () => {
        const response = await fetch("/api/session/state", { credentials: "include" });
        return response.ok ? response.json() : null;
      });
      return parseFigmaSessionUsers(payload);
    } catch {
      return [];
    }
  }

  // 活跃账号的显式信号按可信度取：fuid Cookie → 页面 URL fuid 参数 →
  // 服务端嵌入的 INITIAL_OPTIONS 用户数据；全部缺失则返回空表示未知。
  async #readActiveUserId(page) {
    if (!page) return "";
    const cookies = await readFigmaCookies(this.#context, page).catch(() => []);
    const fuid = cookies.find((cookie) => /^fuid$/i.test(cookie.name) && /^\d+$/.test(cookie.value))?.value;
    if (fuid) return fuid;
    try {
      const urlFuid = new URL(page.url()).searchParams.get("fuid") || "";
      if (/^\d+$/.test(urlFuid)) return urlFuid;
    } catch {
      // 页面地址只是补充信号。
    }
    try {
      const embedded = await page.evaluate(() => {
        const options = globalThis.INITIAL_OPTIONS;
        const data = options?.user_data || options?.user;
        return data?.id ? String(data.id) : "";
      });
      if (/^\d+$/.test(embedded)) return embedded;
    } catch {
      // 嵌入数据不可用时交由调用方兜底。
    }
    return "";
  }

  async #fetchSessionIdentity(preferredPage = null) {
    const page = this.#figmaPage(preferredPage);
    const users = await this.#fetchSessionUsers(page);
    if (users.length === 0) return null;
    return selectSessionIdentity(users, await this.#readActiveUserId(page));
  }

  // 从页面内权威接口读取组织与团队，并按当前活跃用户过滤，
  // 避免多账号会话把别人的空间混进来。
  // Org 账号的完整团队列表不在 user.meta.teams，必须再打 /api/orgs/{id}/teams。
  async readWorkspaces() {
    const page = this.#figmaPage() || await this.getAuthenticatedPage();
    const activeUserId = await this.#readActiveUserId(page);
    const payload = await page.evaluate(async (active) => {
      const load = async (url) => {
        try {
          const response = await fetch(url, { credentials: "include" });
          if (!response.ok) return null;
          return response.json();
        } catch {
          return null;
        }
      };
      const session = await load("/api/session/state");
      const user = await load("/api/user/state");
      const sessionMeta = session?.meta || {};
      const userMeta = user?.meta || {};
      const orgIds = new Set();
      for (const entry of [
        ...(Array.isArray(sessionMeta.org_users) ? sessionMeta.org_users : []),
        ...(Array.isArray(userMeta.org_users) ? userMeta.org_users : []),
      ]) {
        if (!entry?.org_id) continue;
        if (active && entry.user_id && String(entry.user_id) !== String(active)) continue;
        orgIds.add(String(entry.org_id));
      }
      for (const org of [
        ...(Array.isArray(userMeta.orgs) ? userMeta.orgs : []),
        ...(Array.isArray(sessionMeta.orgs) ? sessionMeta.orgs : []),
      ]) {
        if (!org?.id) continue;
        // 没有 org_users 信号时才把 session.orgs 当作候选；有信号则以成员关系为准。
        if (orgIds.size === 0) orgIds.add(String(org.id));
      }
      const orgTeams = [];
      const seen = new Set();
      for (const orgId of orgIds) {
        const result = await load(`/api/orgs/${orgId}/teams`);
        const list = Array.isArray(result?.meta) ? result.meta : (Array.isArray(result) ? result : []);
        for (const team of list) {
          const id = String(team?.id || "").trim();
          if (!/^\d+$/.test(id) || seen.has(id)) continue;
          seen.add(id);
          orgTeams.push({
            id,
            name: String(team?.name || `团队 ${id}`),
            org_id: orgId,
            subscription: team?.subscription || "",
            seat_type: team?.seat_type || team?.plan_key || "",
          });
        }
      }
      return { session, user, orgTeams };
    }, activeUserId).catch(() => null);
    return buildFigmaWorkspaces(payload || {}, activeUserId);
  }

  // Figma 多账号会话以 URL fuid 参数路由活跃账号；期望用户已在本会话中
  // 登录时直接导航切换并回验，无需用户重新获取 Cookie。
  async ensureActiveUser(expectedUserId) {
    const expected = String(expectedUserId || "");
    if (!/^\d+$/.test(expected)) return false;
    const page = this.#figmaPage() || await this.getAuthenticatedPage();
    const users = await this.#fetchSessionUsers(page);
    const sessionUser = users.find((user) => user.id === expected);
    if (!sessionUser) return false;
    if (await this.#readActiveUserId(page) !== expected) {
      await page.goto(`https://www.figma.com/files/recents?fuid=${expected}`, { waitUntil: "domcontentloaded", timeout: 120000 });
      await page.waitForTimeout(1500);
    }
    if (await this.#readActiveUserId(page) !== expected) return false;
    this.#identity = sessionUser;
    this.#status = "connected";
    this.#message = `${this.#accountLabel}已自动切换到会话中的 ${sessionUser.handle}`;
    return true;
  }

  // 核对“此刻”登录的用户；优先权威会话接口，
  // fuid Cookie 只在接口不可达时作为活体兜底。
  async readLiveUserId() {
    const sessionIdentity = await this.#fetchSessionIdentity();
    if (sessionIdentity) return sessionIdentity.id;
    if (!this.#context) return this.#identity?.id || null;
    const page = this.#context.pages().find((candidate) => !candidate.isClosed());
    if (!page) return this.#identity?.id || null;
    const cookies = await readFigmaCookies(this.#context, page).catch(() => []);
    const fuid = cookies.find((cookie) => /^fuid$/i.test(cookie.name) && /^\d+$/.test(cookie.value));
    return fuid?.value || this.#identity?.id || null;
  }

  // 纠错入口：绕过缓存身份与残留 fuid，以当前 authn 会话为准重读用户；
  // 给定期望用户且其已登录在会话中时，自动切换活跃账号。
  async recheckIdentity(expectedUserId = "") {
    if (!this.#context) {
      const error = new Error(`${this.#accountLabel}尚未打开专用 Chrome，请先打开登录窗口或粘贴 Cookie`);
      error.status = 423;
      throw error;
    }
    if (expectedUserId && await this.ensureActiveUser(expectedUserId)) return this.getStatus();
    const sessionIdentity = await this.#fetchSessionIdentity();
    if (sessionIdentity) {
      this.#identity = sessionIdentity;
    } else {
      const page = await this.getAuthenticatedPage();
      this.#identity = await this.#readIdentity(page);
    }
    this.#status = "connected";
    this.#message = `${this.#accountLabel} ${this.#identity.handle} 已重新校验`;
    return this.getStatus();
  }

  async #readIdentity(page) {
    const sessionIdentity = await this.#fetchSessionIdentity(page);
    if (sessionIdentity) return sessionIdentity;
    await page.getByTestId("ProfileButton").waitFor({ timeout: 30000 });
    const candidates = await page.getByTestId("ProfileButton").evaluate((element) => {
      const results = [];
      const seen = new WeakSet();
      const inspect = (value, depth) => {
        if (!value || typeof value !== "object" || depth > 4 || seen.has(value)) return;
        seen.add(value);
        const id = value.id ?? value.userId ?? value.user_id ?? value.fuid;
        const email = value.email ?? value.emailAddress ?? value.email_address;
        const handle = value.handle ?? value.name ?? value.displayName ?? value.display_name;
        if ((id || email) && (email || handle)) results.push({ id, email, handle });
        for (const [key, child] of Object.entries(value)) {
          if (["children", "ownerDocument", "parentNode", "stateNode"].includes(key)) continue;
          inspect(child, depth + 1);
        }
      };
      const fiberKey = Object.keys(element).find((key) => key.startsWith("__reactFiber$"));
      let fiber = fiberKey ? element[fiberKey] : null;
      for (let hops = 0; fiber && hops < 20; hops += 1) {
        inspect(fiber.memoizedProps, 0);
        fiber = fiber.return;
      }
      return results.slice(0, 50);
    });
    const cookies = await readFigmaCookies(this.#context, page);
    for (const cookie of cookies) {
      if (/^(?:fuid|figma[_-]?user[_-]?id)$/i.test(cookie.name) && /^\d+$/.test(cookie.value)) {
        candidates.push({ id: cookie.value });
      }
    }
    const identity = selectFigmaIdentity(candidates, page.url());
    if (!identity?.id) throw new Error("网页登录有效，但无法读取当前 Figma 用户身份，请重新登录");
    return identity;
  }

  async discoverTeams(expectedUserId = "") {
    if (this.#workspaceDiscoveryPromise) return this.#workspaceDiscoveryPromise;
    const discovery = this.#discoverTeamsWithRetry(expectedUserId);
    this.#workspaceDiscoveryPromise = discovery;
    try {
      return await discovery;
    } finally {
      if (this.#workspaceDiscoveryPromise === discovery) this.#workspaceDiscoveryPromise = null;
    }
  }

  async #discoverTeamsWithRetry(expectedUserId = "") {
    const page = await this.getAuthenticatedPage();
    // 多账号 Chrome 会话里，必须先切到 Token 对应的活跃用户，再读 user/state 团队列表。
    if (expectedUserId) {
      const switched = await this.ensureActiveUser(expectedUserId);
      if (!switched) await this.#gotoFiles(page);
    } else {
      await this.#gotoFiles(page);
    }
    await page.getByTestId("ProfileButton").waitFor({ timeout: 30000 });

    // Figma 刚切换 fuid 时 user/state 和左上角计划器可能短暂为空。
    // 先用会话 API，再用 DOM 兜底；空结果按递增间隔重试，只有连续为空才报错。
    const attempts = 4;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const fromSession = await this.#discoverWorkspacesFromSession(page);
      if ((fromSession.teams?.length || 0) > 0 || (fromSession.spaces?.length || 0) > 0) return fromSession;

      const fromDom = await discoverTeamsFromDom(page);
      if (fromDom.length > 0) {
        const teams = fromDom;
        const spaces = buildFigmaSpaces([], teams);
        return { orgs: [], teams, spaces };
      }

      if (attempt < attempts) await page.waitForTimeout(1000 + attempt * 1000);
    }

    throw new Error("已登录 Figma，但多次尝试后仍没有发现可访问的组织或团队空间。请在 Figma 左上角确认该账号下已有空间后重试");
  }

  async #discoverWorkspacesFromSession(page) {
    // 再导航一次 files，确保 user/state 对应当前活跃 fuid，而不是切换前的缓存页。
    await this.#gotoFiles(page);
    await page.waitForTimeout(800);
    const workspaces = await this.readWorkspaces();
    const planId = extractPlanId(page.url());
    const teams = [];
    const seen = new Set();
    for (const team of workspaces.teams || []) {
      const id = String(team.id || "").trim();
      if (!/^\d+$/.test(id) || seen.has(id)) continue;
      seen.add(id);
      teams.push({
        id,
        name: String(team.name || `团队 ${id}`),
        orgId: team.orgId || "",
        planLabel: team.planLabel || "",
        url: planId
          ? `https://www.figma.com/files/${planId}/team/${id}`
          : `https://www.figma.com/files/team/${id}`,
      });
    }
    const orgs = (workspaces.orgs || []).map((org) => ({ id: String(org.id), name: String(org.name || org.id) }));
    const spaces = (workspaces.spaces && workspaces.spaces.length)
      ? workspaces.spaces
      : buildFigmaSpaces(orgs, teams);
    return { orgs, teams, spaces };
  }

  /** 进入已登录的 /files 首页并等待导航就绪，交给来源发现函数使用。 */
  async #openFilesHome() {
    const page = await this.getAuthenticatedPage();
    await this.#gotoFiles(page);
    await page.getByTestId("ProfileButton").waitFor({ timeout: 30000 });
    return page;
  }

  async discoverDrafts() {
    return discoverDraftsOnPage(await this.#openFilesHome());
  }

  async discoverSharedFiles(excludedFileKeys = []) {
    return discoverSharedFilesOnPage(await this.#openFilesHome(), excludedFileKeys);
  }
}
