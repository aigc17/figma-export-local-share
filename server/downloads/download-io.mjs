/**
 * [INPUT]: 依赖 Node fs/path，接收 Playwright Download 对象与目标保存路径
 * [OUTPUT]: 对外提供 persistPlaywrightDownload（等完成再可靠 copy、失败中文化）与 checkDiskSpace（statfs 预检）
 * [POS]: downloads 的落盘与磁盘边界层：临时产物回收、ENOENT/ENOSPC/权限错误在此翻译成可操作提示
 *
 * [自指声明]
 * 1. 一旦我被更新，必须更新本文件 Header
 * 2. 影响外部接口则更新所属 CLAUDE.md
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import fs from "node:fs";
import path from "node:path";

// Figma 单文件可达数百 MB；低于此值继续下载大概率以 ENOSPC 收场。
const minFreeDiskBytes = 500 * 1024 * 1024;

/** 磁盘剩余空间预检：statfs 不可用或目录不存在时不拦截，拿到确切数字才判断。 */
export function checkDiskSpace(directory, minBytes = minFreeDiskBytes) {
  try {
    const stats = fs.statfsSync(directory);
    const freeBytes = Number(stats.bavail) * Number(stats.bsize);
    if (!Number.isFinite(freeBytes)) return { ok: true, freeBytes: null };
    return { ok: freeBytes >= minBytes, freeBytes };
  } catch {
    return { ok: true, freeBytes: null };
  }
}

function translateSaveError(error, savedPath) {
  const message = String(error?.message || error || "");
  if (/ENOENT/i.test(message) && /copyfile|saveAs|no such file/i.test(message)) {
    return `浏览器临时下载文件已丢失，无法写入 ${path.basename(savedPath)}。请保持专用 Chrome 开启后重试该文件；若连续失败，可先「切换账号」重建会话。原始错误：${message}`;
  }
  if (/ENOSPC/i.test(message)) {
    return `磁盘空间不足，无法保存 ${path.basename(savedPath)}。请清理磁盘后重试。`;
  }
  if (/EACCES|EPERM/i.test(message)) {
    return `没有权限写入 ${savedPath}。请检查保存目录权限后重试。`;
  }
  return message;
}

/**
 * 等 Playwright 下载完成后再落盘。
 * 先 failure()/path() 校验临时文件，再 saveAs；失败时退回 copyFile，避免临时产物被回收后只剩 ENOENT。
 */
export async function persistPlaywrightDownload(download, savedPath) {
  fs.mkdirSync(path.dirname(savedPath), { recursive: true });

  const failure = await download.failure().catch((error) => String(error?.message || error || "download failed"));
  if (failure) {
    throw new Error(`浏览器下载失败：${failure}`);
  }

  let tempPath = "";
  try {
    tempPath = await download.path();
  } catch (error) {
    throw new Error(translateSaveError(error, savedPath));
  }

  if (!tempPath || !fs.existsSync(tempPath)) {
    // 个别环境下 path() 为空但 saveAs 仍可用；再试一次官方 API。
    try {
      await download.saveAs(savedPath);
      if (fs.existsSync(savedPath)) return savedPath;
    } catch (error) {
      throw new Error(translateSaveError(error, savedPath));
    }
    throw new Error(`浏览器未留下可写入的临时文件，无法保存 ${path.basename(savedPath)}。请重试该文件。`);
  }

  try {
    await download.saveAs(savedPath);
    if (fs.existsSync(savedPath)) return savedPath;
  } catch (error) {
    // saveAs 内部 copyfile 失败时，用我们已校验存在的 tempPath 再 copy 一次。
    try {
      fs.copyFileSync(tempPath, savedPath);
      if (fs.existsSync(savedPath)) return savedPath;
    } catch (copyError) {
      throw new Error(translateSaveError(copyError, savedPath));
    }
    throw new Error(translateSaveError(error, savedPath));
  }

  // saveAs 未抛错但目标不存在：再强拷一次。
  fs.copyFileSync(tempPath, savedPath);
  if (!fs.existsSync(savedPath)) {
    throw new Error(`文件写入后未找到：${savedPath}`);
  }
  return savedPath;
}
