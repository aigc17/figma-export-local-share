/**
 * [INPUT]: 依赖 Node fs/path
 * [OUTPUT]: 对外提供 writeFileAtomic（temp+rename 原子落盘）与 backupCorruptFile（解析失败时保留 .corrupt 证据）
 * [POS]: server 的本机状态落盘安全层，保证进程中断不产生半截 JSON、凭据与缓存不被静默清零
 *
 * [自指声明]
 * 1. 一旦我被更新，必须更新本文件 Header
 * 2. 影响外部接口则更新所属 CLAUDE.md
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import fs from "node:fs";
import path from "node:path";

/**
 * 原子写文件：先写临时文件再 rename 替换。
 * 直接 writeFileSync 在进程被杀/断电时会留下半截 JSON，读取方 catch 返回 {}
 * 等于把凭据与缓存静默清零；rename 在同一文件系统内是原子操作。
 */
export function writeFileAtomic(filePath, data, { mode = 0o600 } = {}) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tempPath, data, { mode });
  try {
    fs.renameSync(tempPath, filePath);
  } catch (error) {
    fs.rmSync(tempPath, { force: true });
    throw error;
  }
  fs.chmodSync(filePath, mode);
}

/** JSON 解析失败时把原文件复制成 .corrupt 证据，而不是静默吞掉后当作空数据。 */
export function backupCorruptFile(filePath) {
  try {
    fs.copyFileSync(filePath, `${filePath}.corrupt`);
  } catch {
    // 备份失败不阻塞主流程；证据留存是尽力而为。
  }
}
