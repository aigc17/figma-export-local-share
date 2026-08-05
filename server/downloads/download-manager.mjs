/**
 * [INPUT]: 依赖 BrowserSession 已认证页面、config-store 下载策略、DownloadHistory、path-utils 路径规则与 download-io 的落盘/磁盘边界（引用自 ./download-io.mjs [POS]: 落盘与磁盘边界层）
 * [OUTPUT]: 对外提供 DownloadManager：串行下载、文件间随机 5–10 秒节流、细阶段 progress/phaseDetail 心跳、任务/条目 elapsedMs 总耗时、多账号选择、干净原名落盘
 * [POS]: downloads 的核心下载状态机；大文件 preparing 慢爬升 + 墙钟总耗时，暂停恢复以重新生成当前文件实现；磁盘不足、认证页面不可用、登录过期或 Chrome 被关时快速失败并暂停队列，成功后回写最新 authn Cookie，sidecar 写失败不降级成功下载
 *
 * [自指声明]
 * 1. 一旦我被更新，必须更新本文件 Header
 * 2. 若 download-io 的 POS 变化，需检查本文件 INPUT 是否仍准确
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import fs from "node:fs";
import path from "node:path";
import { checkDiskSpace, persistPlaywrightDownload } from "./download-io.mjs";
import { allocateUniqueBaseName, buildFileUrl, buildProjectDirectory, sanitizeSegment } from "./path-utils.mjs";

// 大文件（几百 MB）打开编辑器与导出都可能很久；超时只兜底卡死，不按“普通网页”估。
const editorReadyTimeout = 10 * 60 * 1000;
const downloadEventTimeout = 60 * 60 * 1000;
const minimumDownloadIntervalMs = 5_000;
const maximumDownloadIntervalMs = 10_000;
const averageDownloadIntervalMs = (minimumDownloadIntervalMs + maximumDownloadIntervalMs) / 2;

/** 每个文件结束时重新抽样，返回包含 5 秒和 10 秒边界的整数毫秒。 */
export function randomDownloadIntervalMs(random = Math.random) {
  return minimumDownloadIntervalMs
    + Math.floor(random() * (maximumDownloadIntervalMs - minimumDownloadIntervalMs + 1));
}

function formatElapsed(ms) {
  // 先换算秒再取整，避免 70.063999… 这类浮点尾巴。
  const totalSeconds = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes <= 0) return `${seconds} 秒`;
  return `${minutes} 分 ${String(seconds).padStart(2, "0")} 秒`;
}

function createAuthExpiredError(pageUrl = "") {
  const error = new Error(`Figma 登录已过期或已登出，队列已暂停。请重新连接账号后恢复下载。${pageUrl ? `当前页面：${pageUrl}` : ""}`);
  error.code = "AUTH_EXPIRED";
  return error;
}

function isLoginRedirect(pageUrl) {
  return /\/(?:login|signup)(?:\/|\?|$)/.test(String(pageUrl || ""));
}

/** 专用 Chrome 被用户手动关闭时，Playwright 的等待/操作会以 closed 类错误浮出。 */
function isBrowserGoneError(error) {
  return /Target page, context or browser has been closed|browser has been closed|Target closed|Browser closed/i.test(String(error?.message || ""));
}

function createJob(files, estimatedDurationMs) {
  return {
    id: crypto.randomUUID(),
    status: "running",
    createdAt: new Date().toISOString(),
    completedAt: null,
    stopRequested: false,
    items: files.map((file) => ({
      ...file,
      status: "pending",
      phase: "queued",
      phaseDetail: "等待开始",
      phaseStartedAt: null,
      error: null,
      savedPath: null,
      startedAt: null,
      finishedAt: null,
      estimatedDurationMs,
    })),
  };
}

function phaseElapsedMs(item, now = Date.now()) {
  const mark = item.phaseStartedAt || item.startedAt;
  if (!mark) return 0;
  return Math.max(0, now - new Date(mark).getTime());
}

function itemProgress(item, now) {
  if (item.status === "completed") return 100;
  if (["paused", "failed", "stopped"].includes(item.status)) return item.progressAtPause || 0;
  if (item.status === "pending") return 0;
  // 阶段锚点：preparing 可能极久，用慢爬升避免用户误以为卡死在 20%。
  const fixedProgress = {
    opening: 6,
    loading: 14,
    menu: 26,
    preparing: 36,
    transferring: 88,
    saving: 94,
  };
  if (item.phase !== "preparing") return fixedProgress[item.phase] || 2;
  const elapsed = phaseElapsedMs(item, now);
  const estimate = Math.max(Number(item.estimatedDurationMs) || 90_000, 60_000);
  // 对数式慢爬：前几分钟有感，之后逼近 82% 但不假装快完成。
  const ratio = Math.min(1, Math.log1p(elapsed / 1000) / Math.log1p(estimate / 1000));
  return Math.min(82, 36 + Math.round(ratio * 46));
}

function setItemPhase(item, phase, detail = "") {
  item.phase = phase;
  item.phaseStartedAt = new Date().toISOString();
  item.phaseDetail = detail || "";
}

export class DownloadManager {
  #browserSession;
  #getConfig;
  #history;
  #job = null;
  #runPromise = null;
  #activePage = null;
  #activeDownload = null;
  #activeItemKey = null;
  #controlWake = null;

  constructor(browserSession, getConfig, history = null) {
    this.#browserSession = browserSession;
    this.#getConfig = getConfig;
    this.#history = history;
  }

  getSnapshot() {
    if (!this.#job) return null;
    const now = Date.now();
    const items = this.#job.items.map((item) => {
      const progress = itemProgress(item, now);
      // 条目 elapsed：进行中按 startedAt 累计；完成/失败用 finishedAt；暂停冻结在进入 paused 的时刻。
      let itemElapsedMs = 0;
      if (item.startedAt) {
        const startMs = new Date(item.startedAt).getTime();
        if (item.finishedAt) {
          itemElapsedMs = Math.max(0, new Date(item.finishedAt).getTime() - startMs);
        } else if (["paused", "stopped"].includes(item.status)) {
          const freezeMs = item.phaseStartedAt ? new Date(item.phaseStartedAt).getTime() : startMs;
          itemElapsedMs = Math.max(0, freezeMs - startMs);
        } else if (item.status === "downloading") {
          itemElapsedMs = Math.max(0, now - startMs);
        }
      }
      const phaseWaitMs = item.status === "downloading" ? phaseElapsedMs(item, now) : 0;
      const publicItem = { ...item };
      delete publicItem.controlAction;
      delete publicItem.resumeRequested;
      delete publicItem.pausedBy;
      delete publicItem.progressAtPause;
      // 进行中阶段补一句“已等待”，即使用户刷新也能看到沉没时间。
      let phaseDetail = publicItem.phaseDetail || "";
      if (item.status === "downloading" && ["loading", "menu", "preparing", "transferring", "saving"].includes(item.phase)) {
        const waited = `已等待 ${formatElapsed(phaseWaitMs)}`;
        phaseDetail = phaseDetail
          ? (phaseDetail.includes("已等待") ? phaseDetail : `${phaseDetail} · ${waited}`)
          : waited;
      }
      return { ...publicItem, phaseDetail, progress, elapsedMs: itemElapsedMs };
    });
    const counts = items.reduce(
      (result, item) => {
        result[item.status] = (result[item.status] || 0) + 1;
        return result;
      },
      { pending: 0, downloading: 0, paused: 0, completed: 0, failed: 0, stopped: 0 },
    );
    const progress = items.length
      ? Math.round(items.reduce((total, item) => total + item.progress, 0) / items.length)
      : 0;
    const active = items.find((item) => item.status === "downloading");
    const activeRemaining = active?.startedAt
      ? Math.max(0, active.estimatedDurationMs - (now - new Date(active.startedAt).getTime()))
      : 0;
    const estimatedRemainingMs = this.#job.status === "running"
      ? activeRemaining + counts.pending * ((active?.estimatedDurationMs || 90_000) + averageDownloadIntervalMs)
      : 0;
    // 任务总耗时：墙钟时间（createdAt → completedAt/now），批量出发前用来估真实节奏。
    const jobEndMs = this.#job.completedAt ? new Date(this.#job.completedAt).getTime() : now;
    const elapsedMs = this.#job.createdAt
      ? Math.max(0, jobEndMs - new Date(this.#job.createdAt).getTime())
      : 0;
    return { ...this.#job, items, counts, progress, estimatedRemainingMs, elapsedMs };
  }

  start(files) {
    if (!Array.isArray(files) || files.length === 0) throw new Error("请至少选择一个文件");
    // 下载进行中允许继续追加，避免用户被锁死在当前队列。
    if (["running", "paused"].includes(this.#job?.status)) return this.enqueue(files);
    this.#job = createJob(files, this.#history?.getEstimateMs() || 90_000);
    this.#ensureRun(this.#job);
    return this.getSnapshot();
  }

  enqueue(files) {
    if (!Array.isArray(files) || files.length === 0) throw new Error("请至少选择一个文件");
    if (!this.#job || !["running", "paused"].includes(this.#job.status)) {
      return this.start(files);
    }
    const estimate = this.#history?.getEstimateMs() || 90_000;
    // 仅跳过仍在队列中的 key；已完成/失败/停止的允许再次入队覆盖下载。
    const activeKeys = new Set(
      this.#job.items
        .filter((item) => ["pending", "downloading", "paused"].includes(item.status))
        .map((item) => item.key),
    );
    const additions = [];
    for (const file of files) {
      if (!file?.key || activeKeys.has(file.key)) continue;
      const terminal = this.#job.items.find(
        (item) => item.key === file.key && ["completed", "failed", "stopped"].includes(item.status),
      );
      if (terminal) {
        Object.assign(terminal, {
          ...file,
          status: "pending",
          phase: "queued",
          phaseDetail: "等待开始",
          phaseStartedAt: null,
          error: null,
          savedPath: null,
          startedAt: null,
          finishedAt: null,
          estimatedDurationMs: estimate,
          controlAction: null,
          resumeRequested: false,
          pausedBy: null,
          progressAtPause: 0,
        });
        activeKeys.add(file.key);
        continue;
      }
      additions.push({
        ...file,
        status: "pending",
        phase: "queued",
        phaseDetail: "等待开始",
        phaseStartedAt: null,
        error: null,
        savedPath: null,
        startedAt: null,
        finishedAt: null,
        estimatedDurationMs: estimate,
      });
      activeKeys.add(file.key);
    }
    if (additions.length === 0 && !this.#job.items.some((item) => item.status === "pending")) {
      return this.getSnapshot();
    }
    if (additions.length > 0) this.#job.items.push(...additions);
    this.#job.completedAt = null;
    if (!this.#job.pauseRequested) this.#job.status = "running";
    this.#ensureRun(this.#job);
    return this.getSnapshot();
  }

  #ensureRun(job) {
    if (this.#runPromise || !job || job.clearRequested) return;
    this.#runPromise = this.#run(job)
      .catch((error) => this.#failJob(job, error))
      .finally(() => {
        this.#runPromise = null;
        if (this.#job === job && job.status === "running" && job.items.some((item) => item.status === "pending")) this.#ensureRun(job);
      });
  }

  #failJob(job, error) {
    for (const item of job.items) {
      if (["pending", "downloading"].includes(item.status)) {
        item.status = "failed";
        item.phase = "failed";
        item.error = error.message || "下载作业异常终止";
        item.finishedAt = new Date().toISOString();
      }
    }
    job.status = "failed";
    job.completedAt = new Date().toISOString();
  }

  async stop() {
    if (!this.#job) return null;
    this.#job.stopRequested = true;
    this.#job.status = "stopped";
    for (const item of this.#job.items) {
      if (item.status === "pending") {
        item.status = "stopped";
        item.phase = "stopped";
      }
    }
    const active = this.#job.items.find((item) => item.status === "downloading");
    if (active) {
      active.controlAction = "stop";
      active.progressAtPause = itemProgress(active, Date.now());
      active.status = "stopped";
      active.phase = "stopped";
      await this.#cancelActive();
    }
    this.#signalControl();
    return this.getSnapshot();
  }

  async pauseAll() {
    if (!this.#job) return null;
    this.#job.pauseRequested = true;
    this.#job.status = "paused";
    const active = this.#job.items.find((item) => item.status === "downloading");
    if (active) {
      active.controlAction = "pause";
      active.pausedBy = "all";
      active.progressAtPause = itemProgress(active, Date.now());
      active.status = "paused";
      active.phase = "paused";
      await this.#cancelActive();
    }
    this.#signalControl();
    return this.getSnapshot();
  }

  resumeAll() {
    if (!this.#job) return null;
    this.#job.pauseRequested = false;
    for (const item of this.#job.items) {
      if (item.status !== "paused" || item.pausedBy !== "all") continue;
      if (item.controlAction === "pause") item.resumeRequested = true;
      else {
        item.status = "pending";
        item.phase = "queued";
        item.pausedBy = null;
      }
    }
    this.#job.status = "running";
    this.#signalControl();
    this.#ensureRun(this.#job);
    return this.getSnapshot();
  }

  async pauseItem(key) {
    const item = this.#findItem(key);
    if (!item || !["pending", "downloading"].includes(item.status)) return this.getSnapshot();
    item.progressAtPause = itemProgress(item, Date.now());
    item.pausedBy = "item";
    if (item.status === "downloading") item.controlAction = "pause";
    item.status = "paused";
    item.phase = "paused";
    if (item.controlAction === "pause") await this.#cancelActive();
    this.#signalControl();
    return this.getSnapshot();
  }

  resumeItem(key) {
    const item = this.#findItem(key);
    if (!item || item.status !== "paused") return this.getSnapshot();
    if (item.controlAction === "pause") item.resumeRequested = true;
    else {
      item.status = "pending";
      item.phase = "queued";
      item.pausedBy = null;
    }
    if (!this.#job.pauseRequested) this.#job.status = "running";
    this.#signalControl();
    this.#ensureRun(this.#job);
    return this.getSnapshot();
  }

  async removeItem(key) {
    const item = this.#findItem(key);
    if (!item) return this.getSnapshot();
    if (["downloading", "paused"].includes(item.status) && this.#activeItemKey === key) {
      item.controlAction = "remove";
      await this.#cancelActive();
    } else {
      this.#job.items = this.#job.items.filter((candidate) => candidate.key !== key);
    }
    this.#signalControl();
    if (this.#job.items.length === 0) this.#job = null;
    return this.getSnapshot();
  }

  async clearAll() {
    const job = this.#job;
    if (!job) return null;
    job.clearRequested = true;
    await this.#cancelActive();
    this.#signalControl();
    await this.#runPromise;
    if (this.#job === job) this.#job = null;
    return null;
  }

  #findItem(key) {
    return this.#job?.items.find((item) => item.key === key) || null;
  }

  async #cancelActive() {
    await this.#activeDownload?.cancel().catch(() => {});
    await this.#activePage?.close().catch(() => {});
  }

  #signalControl() {
    this.#controlWake?.();
  }

  #waitForControl(timeoutMs = 0) {
    return new Promise((resolve) => {
      let timer = null;
      const finish = () => {
        if (timer) clearTimeout(timer);
        if (this.#controlWake === finish) this.#controlWake = null;
        resolve();
      };
      this.#controlWake = finish;
      if (timeoutMs > 0) timer = setTimeout(finish, timeoutMs);
    });
  }

  retryFailed() {
    if (!this.#job || ["running", "paused"].includes(this.#job.status)) throw new Error("当前不能重试");
    const failedFiles = this.#job.items
      .filter((item) => item.status === "failed")
      .map((item) => {
        const file = { ...item };
        delete file.status;
        delete file.error;
        delete file.savedPath;
        delete file.phase;
        delete file.phaseDetail;
        delete file.phaseStartedAt;
        delete file.startedAt;
        delete file.finishedAt;
        delete file.estimatedDurationMs;
        delete file.progress;
        delete file.elapsedMs;
        return file;
      });
    return this.start(failedFiles);
  }

  async #run(job) {
    while (!job.clearRequested && !job.stopRequested) {
      if (job.pauseRequested) {
        await this.#waitForControl();
        continue;
      }
      const item = job.items.find((candidate) => candidate.status === "pending");
      if (!item) break;
      const config = this.#getConfig();
      // ENOSPC 是系统性故障：与其等 preparing 十几分钟后写盘失败，不如开工前拦下并暂停队列。
      const disk = checkDiskSpace(config.downloadPath);
      if (!disk.ok) {
        item.status = "failed";
        setItemPhase(item, "failed", "磁盘空间不足");
        item.error = `保存目录所在磁盘剩余空间不足（约 ${Math.round(disk.freeBytes / 1024 / 1024)} MB），队列已暂停。请清理磁盘后恢复下载。`;
        item.finishedAt = new Date().toISOString();
        job.pauseRequested = true;
        job.status = "paused";
        continue;
      }
      let page;
      try {
        page = await this.#browserSession.getAuthenticatedPage();
        this.#activePage = page;
        this.#activeItemKey = item.key;
      } catch (error) {
        item.status = "failed";
        setItemPhase(item, "failed", "无法获取已登录页面，队列已暂停");
        item.error = isBrowserGoneError(error)
          ? `专用 Chrome 窗口已关闭，下载无法开始，队列已暂停。请重新连接后恢复。原始错误：${error.message}`
          : `${error.message || "无法获取已登录页面"}，队列已暂停。请重新连接 Figma 后恢复下载。`;
        item.finishedAt = new Date().toISOString();
        // 页面尚未交给单文件下载器前发生的认证/Chrome 故障同样是系统性问题。
        // 若继续循环，剩余几百项会被瞬间批量判失败；保留为 pending 才可恢复。
        job.pauseRequested = true;
        job.status = "paused";
        continue;
      }
      item.status = "downloading";
      setItemPhase(item, "opening", "正在准备编辑器页面");
      item.startedAt = new Date().toISOString();
      try {
        await this.#downloadOne(page, item, config);
        if (!item.controlAction) {
          item.status = "completed";
          setItemPhase(item, "completed", "下载完成");
          item.finishedAt = new Date().toISOString();
          try {
            this.#history?.record(item, item.savedPath, new Date(item.finishedAt) - new Date(item.startedAt));
          } catch {
            // 文件已经成功落盘；历史账本损坏不应把成功下载降级为失败。
          }
          // 长队列期间 Figma 可能轮换 authn Cookie；成功后同步最新值回本地，
          // 避免重启时用陈旧副本恢复失败。内部自吞异常，不影响队列。
          void this.#browserSession.syncAuthCookie?.();
        }
      } catch (error) {
        if (item.controlAction === "remove") {
          job.items = job.items.filter((candidate) => candidate.key !== item.key);
        } else if (item.controlAction === "pause") {
          item.status = item.resumeRequested ? "pending" : "paused";
          setItemPhase(item, item.resumeRequested ? "queued" : "paused", item.resumeRequested ? "等待继续" : "已暂停");
          item.pausedBy = item.resumeRequested ? null : item.pausedBy;
          item.controlAction = null;
          item.resumeRequested = false;
        } else if (item.controlAction === "stop") {
          item.controlAction = null;
        } else {
          item.status = "failed";
          setItemPhase(item, "failed", "下载失败");
          item.error = error.message;
          item.finishedAt = new Date().toISOString();
          // 登录过期 / 专用 Chrome 被关：后续文件必然全部失败且每个要烧数分钟超时，
          // 立即暂停整个队列，把补救入口（重新连接后恢复）交还给用户。
          if (error.code === "AUTH_EXPIRED" || isBrowserGoneError(error)) {
            if (isBrowserGoneError(error)) {
              item.error = `专用 Chrome 窗口已关闭，下载中断，队列已暂停。请保持窗口开启或重新连接后恢复。原始错误：${error.message}`;
            }
            job.pauseRequested = true;
            job.status = "paused";
          }
        }
      } finally {
        this.#activeDownload = null;
        this.#activePage = null;
        this.#activeItemKey = null;
      }
      // 每个文件结束后都重新随机，避免以固定节奏连续请求 Figma。
      // waitTimeout=0 仅保留给状态机单测跳过真实等待；生产配置不会产生 0。
      if (!job.clearRequested && !job.stopRequested && !job.pauseRequested && config.waitTimeout !== 0) {
        await this.#waitForControl(randomDownloadIntervalMs());
      }
    }
    if (job.clearRequested) return;
    job.status = job.stopRequested
      ? "stopped"
      : job.pauseRequested || job.items.some((item) => item.status === "paused")
        ? "paused"
        : job.items.some((item) => item.status === "failed")
          ? "completed_with_errors"
          : "completed";
    job.completedAt = new Date().toISOString();
  }

  async #dismissEditorChrome(page) {
    // 大文件加载过程中可能反复弹出引导/权限层，尽量清掉以免挡住主菜单。
    // 注意：账号选择页不要乱按 Escape，否则会关掉选择器又进不了文件。
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const accountChooserVisible = await page.getByText(/Choose an account to open|选择一个账户以打开|选择账号以打开/i).first().isVisible().catch(() => false);
      if (accountChooserVisible) break;
      await page.keyboard.press("Escape").catch(() => {});
      await page.getByRole("button", { name: /^(Close|关闭|Got it|知道了|Dismiss|Not now|稍后再说|跳过)$/i }).first().click({ timeout: 1200 }).catch(() => {});
      await page.locator('[aria-label="Close"], [aria-label="关闭"]').first().click({ timeout: 800 }).catch(() => {});
    }
  }

  async #resolveAccountChooser(page) {
    // 多账号 Cookie 档案打开文件时，Figma 会停在 “Choose an account…”，不点选永远没有 main-menu。
    const chooser = page.getByText(/Choose an account to open|选择一个账户以打开|选择账号以打开/i).first();
    const visible = await chooser.isVisible().catch(() => false);
    if (!visible) return false;

    const identity = this.#browserSession.getStatus?.()?.identity
      || this.#browserSession.getIdentity?.()
      || null;
    const email = String(identity?.email || "").trim();
    const handle = String(identity?.handle || "").trim();
    const candidates = [
      email ? page.locator(`text=${email}`).first() : null,
      handle ? page.locator(`text=${handle}`).first() : null,
      page.getByText(/Editor on file|文件编辑者|可编辑/i).first(),
      page.getByText(/@/).first(),
    ].filter(Boolean);

    for (const candidate of candidates) {
      const count = await candidate.count().catch(() => 0);
      if (!count) continue;
      // 点整行（邮箱/角色文字的可点击祖先），而不是纯文本节点。
      const row = candidate.locator("xpath=ancestor-or-self::*[self::button or self::a or @role='button' or @role='link'][1]");
      const target = (await row.count().catch(() => 0)) > 0 ? row.first() : candidate;
      await target.click({ timeout: 15000 }).catch(async () => {
        await candidate.click({ timeout: 15000 });
      });
      // 选择后账号页应消失；给编辑器启动一点时间。
      await chooser.waitFor({ state: "hidden", timeout: 60000 }).catch(() => {});
      await page.waitForTimeout(1500).catch(() => {});
      return true;
    }

    const diagnosticPath = path.resolve(".local/last-download-account-chooser.png");
    fs.mkdirSync(path.dirname(diagnosticPath), { recursive: true });
    await page.screenshot({ path: diagnosticPath }).catch(() => {});
    throw new Error(
      `打开文件时出现账号选择页，但未能自动点选可用账号（优先当前登录账号 / Editor）。页面：${await page.title().catch(() => "")}；URL：${page.url()}`,
    );
  }

  async #downloadOne(page, item, config) {
    setItemPhase(item, "loading", "正在打开 Figma 文件");
    // 大文件首屏渲染可能远超普通网页；domcontentloaded 后还要等编辑器 chrome。
    await page.goto(buildFileUrl(item), { waitUntil: "domcontentloaded", timeout: 180000 });
    // 会话过期时 Figma 会 302 到登录页；不检测就要等 10 分钟主菜单超时且逐文件重复烧时间。
    if (isLoginRedirect(page.url())) throw createAuthExpiredError(page.url());
    setItemPhase(item, "loading", "正在处理账号选择 / 编辑器启动");
    await this.#resolveAccountChooser(page);
    await this.#dismissEditorChrome(page);

    const downloadPromise = page.waitForEvent("download", { timeout: downloadEventTimeout });
    void downloadPromise.catch(() => {});
    setItemPhase(item, "menu", "等待主菜单出现");
    const mainMenu = page.locator([
      "[data-tooltip='main-menu']",
      '[data-tooltip="main-menu"]',
      "button[aria-label*='Main menu' i]",
      "button[aria-label*='主菜单']",
    ].join(", ")).first();
    try {
      // 若主菜单还没出来，可能账号选择页又弹了一次；再解析一次。
      const menuAppeared = await mainMenu.waitFor({ state: "visible", timeout: Math.min(15000, editorReadyTimeout) }).then(() => true).catch(() => false);
      if (!menuAppeared) {
        setItemPhase(item, "menu", "主菜单未就绪，再次检查账号选择页");
        await this.#resolveAccountChooser(page);
        await this.#dismissEditorChrome(page);
        await mainMenu.waitFor({ state: "visible", timeout: editorReadyTimeout });
      }
    } catch {
      // 等待期间被登出同样表现为主菜单永不出现；先识别登录页，再报“主菜单超时”。
      if (isLoginRedirect(page.url())) throw createAuthExpiredError(page.url());
      const diagnosticPath = path.resolve(".local/last-download-menu-timeout.png");
      fs.mkdirSync(path.dirname(diagnosticPath), { recursive: true });
      await page.screenshot({ path: diagnosticPath }).catch(() => {});
      const bodySnippet = await page.evaluate(() => (globalThis.document?.body?.innerText || "").replace(/\s+/g, " ").trim().slice(0, 240)).catch(() => "");
      const stuckOnChooser = /Choose an account to open|选择一个账户以打开|选择账号以打开/i.test(bodySnippet);
      throw new Error(
        stuckOnChooser
          ? `文件仍停在账号选择页，未能进入编辑器。请确认专用 Chrome 已登录目标账号。页面：${await page.title().catch(() => "")}；URL：${page.url()}`
          : `文件打开后长时间未出现主菜单（已等待 ${Math.round(editorReadyTimeout / 60000)} 分钟）。可能是超大文件仍在加载、无编辑权限，或 Figma 弹出了阻挡层。页面：${await page.title().catch(() => "")}；URL：${page.url()}；正文：${bodySnippet || "（空）"}`,
      );
    }
    await this.#dismissEditorChrome(page);
    // click 自己也有 actionability 等待；大文件弹层反复出现时，必须和 waitFor 一样放宽。
    setItemPhase(item, "menu", "正在打开 File → Save local copy");
    try {
      await mainMenu.click({ timeout: editorReadyTimeout });
    } catch (error) {
      const diagnosticPath = path.resolve(".local/last-download-menu-click-timeout.png");
      fs.mkdirSync(path.dirname(diagnosticPath), { recursive: true });
      await page.screenshot({ path: diagnosticPath }).catch(() => {});
      throw new Error(
        `主菜单已出现但无法点击（已等待 ${Math.round(editorReadyTimeout / 60000)} 分钟）。可能被引导层/权限弹窗挡住。原始错误：${error?.message || error}；页面：${await page.title().catch(() => "")}；URL：${page.url()}`,
      );
    }
    const fileMenu = page.getByRole("menuitem", { name: /^(File|文件)$/ });
    await fileMenu.hover({ timeout: editorReadyTimeout });
    await fileMenu.click({ timeout: editorReadyTimeout });
    const visibleMenus = page.locator('[role="menu"]:visible');
    const saveLocalCopy = visibleMenus
      .locator("li")
      .filter({ hasText: /(Save (?:a )?local copy|保存本地副本)/i })
      .last();
    try {
      await saveLocalCopy.click({ timeout: editorReadyTimeout });
    } catch {
      const menuText = (await visibleMenus.allInnerTexts())
        .join(" | ")
        .replace(/\s+/g, " ")
        .slice(0, 1200);
      throw new Error(
        `当前文件没有可用的“Save local copy”入口。页面：${await page.title()}；URL：${page.url()}；可见菜单：${menuText || "（空）"}`,
      );
    }

    setItemPhase(item, "preparing", "Figma 正在打包本地副本（大文件可能需要数分钟）");
    // 导出生成阶段可能非常久；心跳刷新 phaseDetail，并定期截图诊断，不截断等待。
    let heartbeat = null;
    const stopHeartbeat = () => {
      if (heartbeat) {
        clearInterval(heartbeat);
        heartbeat = null;
      }
    };
    heartbeat = setInterval(() => {
      if (item.phase !== "preparing") return;
      const waited = formatElapsed(phaseElapsedMs(item));
      item.phaseDetail = `Figma 正在打包本地副本 · 已等待 ${waited}（大文件属正常，请勿关闭专用 Chrome）`;
    }, 5000);
    try {
      const firstResult = await Promise.race([
        downloadPromise.then((download) => ({ download })),
        page.waitForTimeout(15000).then(async () => {
          const diagnosticPath = path.resolve(".local/last-download-wait.png");
          fs.mkdirSync(path.dirname(diagnosticPath), { recursive: true });
          await page.screenshot({ path: diagnosticPath }).catch(() => {});
          return { diagnosticPath };
        }),
      ]);
      let download = firstResult.download;
      if (!download) {
        setItemPhase(item, "preparing", "仍在等待 Figma 生成下载事件");
        download = await downloadPromise;
      }
      this.#activeDownload = download;
      stopHeartbeat();
      setItemPhase(item, "transferring", "浏览器已开始接收文件流");
      const suggestedFilename = download.suggestedFilename();
      const extension = path.extname(suggestedFilename) || ".fig";
      const projectDirectory = buildProjectDirectory(config.downloadPath, item);
      fs.mkdirSync(projectDirectory, { recursive: true });
      // 文件名保持 Figma 原名；同名冲突才加 " 1" / " 2"。同 key 再下则覆盖原副本。
      const existingForKey = this.#findExistingPathForKey(projectDirectory, item.key, extension);
      const baseName = existingForKey
        ? path.parse(existingForKey).name
        : allocateUniqueBaseName(item.name, extension, (fileName) => fs.existsSync(path.join(projectDirectory, fileName)));
      const savedPath = path.join(projectDirectory, `${baseName}${extension}`);
      setItemPhase(item, "saving", `正在写入 ${path.basename(savedPath)}`);
      // 等浏览器把临时文件收完再落盘，避免 saveAs 时 temp 已被回收导致 ENOENT。
      await persistPlaywrightDownload(download, savedPath);
      item.savedPath = savedPath;
      // 同目录写 sidecar JSON：记录 key/团队/项目，文件名本身不再塞 ID。
      const relativeDirectory = path.relative(config.downloadPath, projectDirectory).split(path.sep).filter(Boolean);
      const sidecar = {
        key: item.key,
        name: item.name,
        teamId: item.teamId || "",
        teamName: item.teamName || "",
        projectId: item.projectId || "",
        projectName: item.projectName || "",
        source: item.source || "team",
        migrationCategory: item.migrationCategory || "all-files",
        editorType: item.editorType || "figma",
        figmaUrl: buildFileUrl(item),
        folderPath: relativeDirectory,
        fileName: path.basename(savedPath),
        savedPath,
        downloadedAt: new Date().toISOString(),
      };
      try {
        fs.writeFileSync(path.join(projectDirectory, `${baseName}.json`), `${JSON.stringify(sidecar, null, 2)}\n`, "utf8");
      } catch {
        // .fig 已成功落盘；sidecar 只是索引，写失败不应把成功下载降级为失败。
      }
    } finally {
      stopHeartbeat();
    }
  }

  #findExistingPathForKey(directory, key, extension) {
    if (!key || !fs.existsSync(directory)) return null;
    const ext = extension || ".fig";
    // 1) sidecar JSON 记了 key
    for (const entry of fs.readdirSync(directory)) {
      if (!entry.endsWith(".json")) continue;
      try {
        const payload = JSON.parse(fs.readFileSync(path.join(directory, entry), "utf8"));
        if (payload?.key !== key) continue;
        const figName = typeof payload.fileName === "string" && payload.fileName
          ? payload.fileName
          : `${path.parse(entry).name}${ext}`;
        const figPath = path.join(directory, figName);
        if (fs.existsSync(figPath)) return figPath;
        const sibling = path.join(directory, `${path.parse(entry).name}${ext}`);
        if (fs.existsSync(sibling)) return sibling;
      } catch {
        // 忽略损坏 sidecar
      }
    }
    // 2) 旧版 `名称 (key).ext`
    const legacySuffix = `(${sanitizeSegment(key)})`;
    const legacy = fs.readdirSync(directory).find((entry) => path.parse(entry).name.endsWith(legacySuffix));
    return legacy ? path.join(directory, legacy) : null;
  }
}
