/**
 * [INPUT]: 依赖 Node fs/path、本地 .local 状态目录、path-utils 的分类目录/旧目录兼容规则与 storage/fs-utils 的原子落盘
 * [OUTPUT]: 对外提供 DownloadHistory：原子持久化/列出/清除成功记录；识别 sidecar 干净原名、旧版 名称(key) 与历史路径；单条 stat 失败不拖垮列表
 * [POS]: server 的下载事实账本，隔离队列执行与“是否已下载”的跨会话判断
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import fs from "node:fs";
import path from "node:path";
import { buildProjectDirectoryCandidates, sanitizeSegment } from "./path-utils.mjs";
import { backupCorruptFile, writeFileAtomic } from "../storage/fs-utils.mjs";

const defaultEstimateMs = 90_000;

function readJson(filePath) {
  if (!fs.existsSync(filePath)) return { version: 1, records: {} };
  try {
    const value = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return value?.records ? value : { version: 1, records: {} };
  } catch {
    backupCorruptFile(filePath);
    return { version: 1, records: {} };
  }
}

export class DownloadHistory {
  #historyPath;

  constructor(historyPath = path.resolve(".local/download-history.json")) {
    this.#historyPath = historyPath;
  }

  getEstimateMs() {
    const durations = Object.values(readJson(this.#historyPath).records)
      .map((record) => Number(record.durationMs))
      .filter((duration) => Number.isFinite(duration) && duration > 0)
      .slice(-20)
      .sort((left, right) => left - right);
    if (!durations.length) return defaultEstimateMs;
    const middle = Math.floor(durations.length / 2);
    const median = durations.length % 2
      ? durations[middle]
      : (durations[middle - 1] + durations[middle]) / 2;
    return Math.min(Math.max(Math.round(median), 30_000), 10 * 60_000);
  }

  list() {
    return Object.values(readJson(this.#historyPath).records)
      .filter((record) => record?.savedPath && fs.existsSync(record.savedPath))
      .map((record) => {
        // existsSync 与 statSync 之间文件可能被删除；单条读取失败不应让整个历史接口 500。
        let bytes = Number(record.bytes) || null;
        if (!bytes) {
          try {
            bytes = fs.statSync(record.savedPath).size || null;
          } catch {
            bytes = null;
          }
        }
        return { ...record, bytes };
      })
      .sort((left, right) => new Date(right.downloadedAt || 0) - new Date(left.downloadedAt || 0));
  }

  clear() {
    if (fs.existsSync(this.#historyPath)) fs.rmSync(this.#historyPath);
  }

  record(file, savedPath, durationMs) {
    const history = readJson(this.#historyPath);
    const stats = fs.existsSync(savedPath) ? fs.statSync(savedPath) : null;
    history.records[file.key] = {
      key: file.key,
      name: file.name,
      teamId: file.teamId,
      teamName: file.teamName || null,
      projectId: file.projectId,
      projectName: file.projectName,
      savedPath,
      editorType: file.editorType || null,
      migrationCategory: file.migrationCategory || "all-files",
      downloadedAt: new Date().toISOString(),
      durationMs: Math.max(0, Math.round(durationMs)),
      bytes: stats?.size || null,
    };
    writeFileAtomic(this.#historyPath, JSON.stringify(history, null, 2));
    return history.records[file.key];
  }

  annotate(projects, downloadPath) {
    const records = readJson(this.#historyPath).records;
    // 同一项目的成百上千个文件共享同一目录；每目录一次 readdir + sidecar 解析，
    // 避免逐文件重复扫盘把 GET /api/inventory 拖成 O(files × dirs) 的同步 IO。
    const directoryCache = new Map();
    return projects.map((project) => ({
      ...project,
      files: project.files.map((file) => {
        const record = records[file.key];
        const recordedPath = record?.savedPath && fs.existsSync(record.savedPath) ? record.savedPath : null;
        const savedPath = recordedPath || this.#findExistingCopy(file, downloadPath, directoryCache);
        return {
          ...file,
          downloaded: Boolean(savedPath),
          downloadedAt: savedPath ? record?.downloadedAt || null : null,
          savedPath: savedPath || null,
        };
      }),
    }));
  }

  /** 每个目录只扫一次：entries 列表 + 按 key 索引的 sidecar；目录不存在缓存 null。 */
  #scanDirectory(directory, cache) {
    if (cache.has(directory)) return cache.get(directory);
    let scan = null;
    if (fs.existsSync(directory)) {
      const entries = fs.readdirSync(directory);
      const sidecarsByKey = new Map();
      for (const entry of entries) {
        if (!entry.endsWith(".json")) continue;
        try {
          const payload = JSON.parse(fs.readFileSync(path.join(directory, entry), "utf8"));
          if (payload?.key) sidecarsByKey.set(String(payload.key), { entry, payload });
        } catch {
          // 忽略损坏 sidecar
        }
      }
      scan = { entries, sidecarsByKey };
    }
    cache.set(directory, scan);
    return scan;
  }

  #findExistingCopy(file, downloadPath, directoryCache = new Map()) {
    const legacySuffix = `(${sanitizeSegment(file.key)})`;
    const cleanName = sanitizeSegment(file.name);
    for (const directory of buildProjectDirectoryCandidates(downloadPath, file)) {
      const scan = this.#scanDirectory(directory, directoryCache);
      if (!scan) continue;
      // sidecar JSON（干净文件名方案的权威索引）
      const sidecar = scan.sidecarsByKey.get(String(file.key));
      if (sidecar) {
        const { entry, payload } = sidecar;
        if (typeof payload.savedPath === "string" && fs.existsSync(payload.savedPath)) return payload.savedPath;
        const figName = typeof payload.fileName === "string" && payload.fileName
          ? payload.fileName
          : `${path.parse(entry).name}.fig`;
        const figPath = path.join(directory, figName);
        if (fs.existsSync(figPath)) return figPath;
      }
      // 旧版：名称 (key).fig
      const legacy = scan.entries.find((entry) => path.parse(entry).name.endsWith(legacySuffix));
      if (legacy) return path.join(directory, legacy);
      // 干净原名（无序号）；有序号的副本依赖 sidecar/历史，避免同名误判
      const exact = scan.entries.find((entry) => path.parse(entry).name === cleanName && !entry.endsWith(".json"));
      if (exact) return path.join(directory, exact);
    }
    return null;
  }
}
