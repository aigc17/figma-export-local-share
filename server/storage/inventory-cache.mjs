/**
 * [INPUT]: 依赖 Node fs/path 与 storage/fs-utils 的原子落盘，接收已验证 Figma 用户、三来源项目清单与逐项目失败警告
 * [OUTPUT]: 对外提供 InventoryCache：按团队/个人/共享源增量合并、分源 refreshedAt 时间戳、全局 refreshedAt 与 owner 绑定
 * [POS]: server 的本机清单事实边界；空间级懒加载只刷新选中源，不得用残缺全量覆盖其它空间缓存
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import fs from "node:fs";
import path from "node:path";
import { backupCorruptFile, writeFileAtomic } from "./fs-utils.mjs";

function emptySnapshot() {
  return {
    ownerId: null,
    teams: [],
    orgs: [],
    spaces: [],
    projects: [],
    warnings: [],
    refreshedAt: null,
    refreshedAtBySource: {},
  };
}

function normalizeSourceMap(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value)
      .map(([key, stamp]) => [String(key), typeof stamp === "string" ? stamp : null])
      .filter((entry) => entry[0] && entry[1]),
  );
}

function latestStamp(map = {}) {
  let latest = null;
  let latestMs = -1;
  for (const stamp of Object.values(map)) {
    const ms = new Date(stamp).getTime();
    if (Number.isFinite(ms) && ms > latestMs) {
      latestMs = ms;
      latest = stamp;
    }
  }
  return latest;
}

export class InventoryCache {
  #cachePath;

  constructor(cachePath = path.resolve(".local/inventory-cache.json")) {
    this.#cachePath = cachePath;
  }

  getSnapshot() {
    if (!fs.existsSync(this.#cachePath)) return emptySnapshot();
    try {
      const value = JSON.parse(fs.readFileSync(this.#cachePath, "utf8"));
      const teams = Array.isArray(value.teams) ? value.teams : [];
      const orgs = Array.isArray(value.orgs) ? value.orgs : [];
      const spaces = Array.isArray(value.spaces) ? value.spaces : [];
      const refreshedAtBySource = normalizeSourceMap(value.refreshedAtBySource);
      // 旧缓存只有全局 refreshedAt：迁移时不伪造分源时间，避免误判未抓过的空间“已新鲜”。
      const refreshedAt = value.refreshedAt || latestStamp(refreshedAtBySource) || null;
      return {
        ownerId: value.ownerId ? String(value.ownerId) : null,
        teams,
        orgs,
        spaces,
        projects: Array.isArray(value.projects) ? value.projects : [],
        warnings: Array.isArray(value.warnings) ? value.warnings : [],
        refreshedAt,
        refreshedAtBySource,
      };
    } catch {
      backupCorruptFile(this.#cachePath);
      return emptySnapshot();
    }
  }

  saveTeams(teams, ownerId, { orgs = [], spaces = [] } = {}) {
    return this.#write({
      ...this.getSnapshot(),
      ownerId: String(ownerId || "") || null,
      teams,
      orgs: Array.isArray(orgs) ? orgs : [],
      spaces: Array.isArray(spaces) ? spaces : [],
    });
  }

  mergeInventory(inventory, refreshedTeamIds = inventory.projects.map((project) => project.teamId), ownerId = null, { markRefreshed = true } = {}) {
    const current = this.getSnapshot();
    const selectedTeamIds = new Set((refreshedTeamIds || []).map(String).filter(Boolean));
    const failedTeamIds = new Set((inventory.warnings || []).filter((warning) => !warning.projectId).map((warning) => String(warning.teamId)));
    const failedProjectIds = new Set((inventory.warnings || []).filter((warning) => warning.projectId).map((warning) => String(warning.projectId)));
    const untouchedProjects = current.projects.filter((project) =>
      !selectedTeamIds.has(String(project.teamId))
      || failedTeamIds.has(String(project.teamId))
      || failedProjectIds.has(String(project.id)));

    // 分源刷新：只替换本次涉及源的 warning，其它空间告警保留。
    const keptWarnings = (current.warnings || []).filter((warning) => !selectedTeamIds.has(String(warning.teamId)));
    const nextWarnings = [...keptWarnings, ...(inventory.warnings || [])];

    const refreshedAtBySource = { ...current.refreshedAtBySource };
    let refreshedAt = current.refreshedAt;
    if (markRefreshed) {
      const stamp = new Date().toISOString();
      for (const sourceId of selectedTeamIds) refreshedAtBySource[sourceId] = stamp;
      refreshedAt = stamp;
    }

    return this.#write({
      ...current,
      ownerId: String(ownerId || current.ownerId || "") || null,
      projects: [...untouchedProjects, ...inventory.projects],
      warnings: nextWarnings,
      refreshedAt,
      refreshedAtBySource,
    });
  }

  /**
   * 局部重试合并：只替换指定团队/项目，warnings 由调用方给出完整下一版列表。
   * 不推进 refreshedAt / 分源时间戳，避免「只重试几个失败源」被当成刷新完成。
   */
  mergeRetry(inventory, {
    ownerId = null,
    replaceTeamIds = [],
    replaceProjectIds = [],
    warnings = [],
  } = {}) {
    const current = this.getSnapshot();
    const teamSet = new Set(replaceTeamIds.map(String));
    const projectSet = new Set(replaceProjectIds.map(String));
    const untouchedProjects = current.projects.filter((project) =>
      !teamSet.has(String(project.teamId)) && !projectSet.has(String(project.id)));
    return this.#write({
      ...current,
      ownerId: String(ownerId || current.ownerId || "") || null,
      projects: [...untouchedProjects, ...(inventory.projects || [])],
      warnings: Array.isArray(warnings) ? warnings : [],
      refreshedAt: current.refreshedAt,
      refreshedAtBySource: current.refreshedAtBySource,
    });
  }

  clear() {
    if (fs.existsSync(this.#cachePath)) fs.rmSync(this.#cachePath);
  }

  #write(value) {
    writeFileAtomic(this.#cachePath, JSON.stringify(value, null, 2));
    return value;
  }
}
