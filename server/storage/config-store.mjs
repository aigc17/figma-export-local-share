/**
 * [INPUT]: 依赖 Node fs/path、dotenv 环境变量与 storage/fs-utils 的原子落盘，接收源账号凭据、多 Team ID、首次接入完成事实与下载策略
 * [OUTPUT]: 对外提供单账号配置读取、原子更新与凭据清除；解析损坏时留 .corrupt 证据而非静默清零
 * [POS]: server 的本地秘密存储层，将敏感值隔离在 Git 忽略的 .local 目录并允许显式归零
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { backupCorruptFile, writeFileAtomic } from "./fs-utils.mjs";

dotenv.config();

const stateDirectory = path.resolve(".local");
const configPath = path.join(stateDirectory, "config.json");

const defaults = {
  accessToken: process.env.FIGMA_ACCESS_TOKEN || "",
  authCookie: process.env.FIGMA_AUTH_COOKIE || "",
  teamId: "",
  teamIds: [],
  downloadPath: process.env.DOWNLOAD_PATH || path.resolve("downloads"),
  waitTimeout: Math.max(Number(process.env.WAIT_TIMEOUT) || 15000, 10000),
  setupCompletedAt: null,
};

function readStoredConfig() {
  if (!fs.existsSync(configPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(configPath, "utf8"));
  } catch {
    // 凭据文件损坏是重大事件：留证据而不是静默当作首次使用。
    backupCorruptFile(configPath);
    return {};
  }
}

export function getConfig() {
  const config = { ...defaults, ...readStoredConfig() };
  const teamIds = Array.isArray(config.teamIds) && config.teamIds.length
    ? config.teamIds.map(String).filter((teamId) => /^\d+$/.test(teamId))
    : config.teamId && /^\d+$/.test(String(config.teamId))
      ? [String(config.teamId)]
      : [];
  return {
    accessToken: config.accessToken || "",
    authCookie: config.authCookie || "",
    teamId: teamIds[0] || "",
    teamIds,
    downloadPath: config.downloadPath || defaults.downloadPath,
    waitTimeout: config.waitTimeout || defaults.waitTimeout,
    setupCompletedAt: config.setupCompletedAt || null,
  };
}

export function getPublicConfig() {
  const config = getConfig();
  return {
    teamId: config.teamId,
    teamIds: config.teamIds,
    downloadPath: config.downloadPath,
    waitTimeout: config.waitTimeout,
    tokenConfigured: Boolean(config.accessToken),
    authCookieConfigured: Boolean(config.authCookie),
    setupCompletedAt: config.setupCompletedAt || null,
  };
}

export function updateConfig(input) {
  const current = getConfig();
  const teamIds = Array.isArray(input.teamIds)
    ? [...new Set(input.teamIds.map((teamId) => String(teamId).trim()).filter(Boolean))]
    : input.teamId !== undefined
      ? [String(input.teamId).trim()].filter(Boolean)
      : current.teamIds;
  const next = {
    accessToken:
      typeof input.accessToken === "string" && input.accessToken.trim()
        ? input.accessToken.trim()
        : current.accessToken,
    authCookie:
      typeof input.authCookie === "string" && input.authCookie.trim()
        ? input.authCookie.trim()
        : current.authCookie,
    teamId: teamIds[0] || "",
    teamIds,
    downloadPath: path.resolve(String(input.downloadPath || current.downloadPath)),
    waitTimeout: Math.min(Math.max(Number(input.waitTimeout) || 15000, 10000), 120000),
    setupCompletedAt: input.setupCompletedAt === undefined ? current.setupCompletedAt || null : input.setupCompletedAt || null,
  };

  if (next.teamIds.some((teamId) => !/^\d+$/.test(teamId))) {
    throw new Error("Team ID 应为纯数字，可填写多个");
  }

  fs.mkdirSync(next.downloadPath, { recursive: true });
  writeFileAtomic(configPath, JSON.stringify(next, null, 2));
  return getPublicConfig();
}

export function clearConfig() {
  const cleared = {
    accessToken: "",
    authCookie: "",
    teamId: "",
    teamIds: [],
    downloadPath: defaults.downloadPath,
    waitTimeout: defaults.waitTimeout,
    setupCompletedAt: null,
  };
  writeFileAtomic(configPath, JSON.stringify(cleared, null, 2));
  return getPublicConfig();
}
