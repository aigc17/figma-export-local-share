/**
 * [INPUT]: 依赖 Node path，接收 Figma 分类、团队/个人/共享来源、项目、file key 与 editor type
 * [OUTPUT]: 对外提供安全路径边界、按 UTF-8 字节截断的干净团队/项目目录名、allocateUniqueBaseName 重名序号与多产品编辑器 URL
 * [POS]: server 的纯函数规则层，被下载管理器、历史账本与回归测试共享
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import path from "node:path";

const categoryDirectoryNames = {
  "all-files": "全部文件",
  "created-by-me": "我创建的",
  "shared-with-me": "与我共享",
};

// 文件系统 NAME_MAX 以字节计（APFS/ext4 = 255）；预留重名序号 " 9999" 与 ".json" 后缀空间。
const maxSegmentBytes = 180;
const utf8 = new TextEncoder();

/** 按 UTF-8 字节截断：中文等多字节名称按字符截会越界触发 ENAMETOOLONG。 */
function truncateUtf8Bytes(value, maxBytes) {
  if (utf8.encode(value).length <= maxBytes) return value;
  let result = "";
  let bytes = 0;
  for (const char of value) {
    const size = utf8.encode(char).length;
    if (bytes + size > maxBytes) break;
    result += char;
    bytes += size;
  }
  return result;
}

export function sanitizeSegment(value) {
  const clean = String(value || "untitled")
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 140);
  return truncateUtf8Bytes(clean, maxSegmentBytes).trim() || "untitled";
}

export function isPathInside(rootPath, candidatePath) {
  const relative = path.relative(path.resolve(rootPath), path.resolve(candidatePath));
  return Boolean(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function teamDirectoryName(file) {
  if (file.teamName) return sanitizeSegment(file.teamName);
  return sanitizeSegment(file.teamId || "未知团队");
}

function projectDirectoryName(file) {
  if (file.projectName) return sanitizeSegment(file.projectName);
  return sanitizeSegment(file.projectId || "未知项目");
}

/** 旧版：名称后附 (id)，仅用于发现已有副本。 */
function legacyTeamDirectoryName(file) {
  return file.teamName
    ? `${sanitizeSegment(file.teamName)} (${sanitizeSegment(file.teamId)})`
    : sanitizeSegment(file.teamId);
}

function legacyProjectDirectoryName(file) {
  return `${sanitizeSegment(file.projectName)} (${sanitizeSegment(file.projectId)})`;
}

export function buildProjectDirectory(downloadPath, file) {
  const categoryName = categoryDirectoryNames[file.migrationCategory] || categoryDirectoryNames["all-files"];
  if (file.source === "drafts") {
    return path.join(downloadPath, categoryName, "个人空间", "草稿");
  }
  if (file.source === "shared") {
    return path.join(downloadPath, categoryName, "直接共享");
  }
  return path.join(
    downloadPath,
    categoryName,
    teamDirectoryName(file),
    projectDirectoryName(file),
  );
}

export function buildProjectDirectoryCandidates(downloadPath, file) {
  const sourceCategories = file.source === "shared"
    ? ["shared-with-me"]
    : ["all-files", "created-by-me"];
  const categories = file.migrationCategory
    ? [file.migrationCategory, ...sourceCategories]
    : sourceCategories;
  const uniqueCategories = [...new Set(categories)];
  const clean = uniqueCategories.map((migrationCategory) => buildProjectDirectory(downloadPath, { ...file, migrationCategory }));
  const legacyNamed = uniqueCategories.map((migrationCategory) => path.join(
    downloadPath,
    categoryDirectoryNames[migrationCategory],
    legacyTeamDirectoryName(file),
    legacyProjectDirectoryName(file),
  ));
  const legacyTeamId = uniqueCategories.map((migrationCategory) => path.join(
    downloadPath,
    categoryDirectoryNames[migrationCategory],
    sanitizeSegment(file.teamId),
    legacyProjectDirectoryName(file),
  ));
  const bareLegacy = path.join(
    downloadPath,
    sanitizeSegment(file.teamId),
    legacyProjectDirectoryName(file),
  );
  return [...new Set([...clean, ...legacyNamed, ...legacyTeamId, bareLegacy])];
}

/**
 * 在目标目录内为 baseName + extension 分配不冲突路径。
 * 重名时依次使用 `名称 1`、`名称 2`…；exists 由调用方注入（便于单测）。
 */
export function allocateUniqueBaseName(baseName, extension, exists) {
  const cleanBase = sanitizeSegment(baseName);
  const ext = extension.startsWith(".") ? extension : `.${extension || "fig"}`;
  const taken = (name) => exists(`${name}${ext}`) || exists(`${name}.json`);
  if (!taken(cleanBase)) return cleanBase;
  for (let index = 1; index < 10_000; index += 1) {
    const candidate = `${cleanBase} ${index}`;
    if (!taken(candidate)) return candidate;
  }
  return `${cleanBase} ${Date.now()}`;
}

export function buildFileUrl(file) {
  const routes = { figjam: "board", slides: "slides", buzz: "buzz", make: "make", site: "site" };
  const route = routes[file.editorType] || "design";
  return `https://www.figma.com/${route}/${file.key}/`;
}
