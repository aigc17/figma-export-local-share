/**
 * [INPUT]: 依赖 Node fs/path、本地 .local 状态、项目文件来源标记与 figma-api 的创建者元数据读取能力
 * [OUTPUT]: 对外提供 CreatorIndex，直接纳入个人草稿、排除共享来源、后台增量索引团队文件创建者、运行中接收新清单并在当前批次后补跑，以及清除持久化身份缓存
 * [POS]: server 的“我创建的”事实索引，以来源事实识别草稿与共享边界、以 metadata 识别团队文件，避免阻塞清单主链路；1.5s 低步频给交互式刷新让出 Token 配额，最新完整清单覆盖待补跑请求
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import fs from "node:fs";
import path from "node:path";
import { loadFileCreator } from "./figma-api.mjs";
import { backupCorruptFile, writeFileAtomic } from "./storage/fs-utils.mjs";

function readRecords(filePath) {
  if (!fs.existsSync(filePath)) return {};
  try {
    const value = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return value?.records && typeof value.records === "object" ? value.records : {};
  } catch {
    backupCorruptFile(filePath);
    return {};
  }
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export class CreatorIndex {
  #cachePath;
  #loadCreator;
  #delayMs;
  #records;
  #state = {
    status: "idle",
    totalFiles: 0,
    completedFiles: 0,
    failedFiles: 0,
    rateLimited: false,
    message: "尚未开始识别文件创建者",
  };
  #fileKeys = new Set();
  #intrinsicOwnFileKeys = new Set();
  #excludedOwnFileKeys = new Set();
  #currentUserId = "";
  #generation = 0;
  #restartRequest = null;

  constructor(
    cachePath = path.resolve(".local/creator-index.json"),
    loadCreator = loadFileCreator,
    // 后台索引与交互式清单刷新共用同一 Token 配额：1.5s 步频（约 40 次/分钟）
    // 给“刷新列表”留出余量，否则串行拉项目文件会被后台索引烧掉的配额打成 429。
    delayMs = 1500,
  ) {
    this.#cachePath = cachePath;
    this.#loadCreator = loadCreator;
    this.#delayMs = delayMs;
    this.#records = readRecords(cachePath);
  }

  start(projects, accessToken, currentUserId) {
    const files = [...new Map(projects.flatMap((project) => project.files || []).map((file) => [file.key, file])).values()];
    this.#fileKeys = new Set(files.map((file) => file.key));
    this.#intrinsicOwnFileKeys = new Set(files.filter((file) => file.source === "drafts").map((file) => file.key));
    this.#excludedOwnFileKeys = new Set(files.filter((file) => file.source === "shared").map((file) => file.key));
    this.#currentUserId = String(currentUserId || "");
    if (this.#state.status === "running") {
      // 清单刷新可能在旧批次仍运行时加入团队文件。保存最新完整请求，当前批次结束后
      // 以已落盘 records 去重补跑；只保留最后一次，因为每次调用都传完整清单。
      this.#restartRequest = { projects, accessToken, currentUserId };
      this.#state.totalFiles = files.length;
      this.#state.message = "文件清单已更新，当前批次结束后继续识别新增文件";
      return this.getSnapshot();
    }
    this.#restartRequest = null;

    const pending = files.filter((file) => !this.#intrinsicOwnFileKeys.has(file.key) && !this.#excludedOwnFileKeys.has(file.key) && !this.#records[file.key]);
    this.#state = {
      status: pending.length ? "running" : "done",
      totalFiles: files.length,
      completedFiles: files.length - pending.length,
      failedFiles: 0,
      rateLimited: false,
      message: pending.length ? "正在后台识别我创建的文件" : "文件创建者识别已完成",
    };
    const generation = ++this.#generation;
    if (pending.length) void this.#run(pending, accessToken, generation);
    return this.getSnapshot();
  }

  getSnapshot() {
    const ownFileKeys = [...this.#fileKeys].filter((key) => !this.#excludedOwnFileKeys.has(key) && (this.#intrinsicOwnFileKeys.has(key) || this.#records[key]?.creatorId === this.#currentUserId));
    return { ...this.#state, ownFileKeys };
  }

  clear() {
    this.#generation += 1;
    this.#records = {};
    this.#fileKeys = new Set();
    this.#intrinsicOwnFileKeys = new Set();
    this.#excludedOwnFileKeys = new Set();
    this.#currentUserId = "";
    this.#restartRequest = null;
    this.#state = {
      status: "idle",
      totalFiles: 0,
      completedFiles: 0,
      failedFiles: 0,
      rateLimited: false,
      message: "尚未开始识别文件创建者",
    };
    if (fs.existsSync(this.#cachePath)) fs.rmSync(this.#cachePath);
  }

  async #run(files, accessToken, generation) {
    for (let index = 0; index < files.length; index += 1) {
      if (generation !== this.#generation) return;
      const file = files[index];
      let settled = false;
      while (!settled) {
        try {
          const creator = await this.#loadCreator(file.key, accessToken);
          if (generation !== this.#generation) return;
          this.#records[file.key] = {
            creatorId: creator?.id || null,
            creatorHandle: creator?.handle || "",
            checkedAt: new Date().toISOString(),
          };
          this.#save();
          this.#state.rateLimited = false;
          settled = true;
        } catch (error) {
          if (error?.status === 429) {
            this.#state.rateLimited = true;
            this.#state.message = "Figma 正在限流，稍后自动继续识别";
            await wait(Math.max(1000, error.retryAfterMs || 60_000));
            if (generation !== this.#generation) return;
            continue;
          }
          this.#state.failedFiles += 1;
          settled = true;
          if (error?.status === 403) {
            this.#state.status = "error";
            this.#state.completedFiles += 1;
            this.#state.failedFiles += files.length - index - 1;
            this.#state.message = "Token 缺少 file_metadata:read 权限，无法识别我创建的文件";
            return;
          }
        }
      }
      this.#state.completedFiles += 1;
      this.#state.message = "正在后台识别我创建的文件";
      if (this.#delayMs > 0 && index < files.length - 1) await wait(this.#delayMs);
    }
    this.#state.status = "done";
    this.#state.rateLimited = false;
    this.#state.message = this.#state.failedFiles
      ? `创建者识别完成，${this.#state.failedFiles} 个文件暂时无法读取`
      : "文件创建者识别已完成";
    const restartRequest = this.#restartRequest;
    this.#restartRequest = null;
    if (generation === this.#generation && restartRequest) {
      this.start(restartRequest.projects, restartRequest.accessToken, restartRequest.currentUserId);
    }
  }

  #save() {
    writeFileAtomic(this.#cachePath, JSON.stringify({ version: 1, records: this.#records }, null, 2));
  }
}
