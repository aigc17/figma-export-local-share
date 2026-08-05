/**
 * [INPUT]: 依赖 page-discovery 的网格等待与文件收集（引用自 ./page-discovery.mjs [POS]: 页面级发现层），接收已登录并位于 /files 的 Playwright 页面
 * [OUTPUT]: 对外提供 discoverDraftsOnPage 与 discoverSharedFilesOnPage，产出带来源标记的“个人空间/草稿”“与我共享/直接共享”虚拟项目
 * [POS]: figma-session 的非团队来源镜像层：把 Figma 无 REST 接口的草稿与直接共享页面折叠成清单项目
 *
 * [自指声明]
 * 1. 一旦我被更新，必须更新本文件 Header
 * 2. 若 page-discovery 的 POS 变化，需检查本文件 INPUT 是否仍准确
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import { collectSupportedFiles, waitForFileGrid } from "./page-discovery.mjs";

const draftTeamId = "personal-space";
const draftProjectId = "drafts";
const sharedTeamId = "shared-space";
const sharedProjectId = "shared-with-me";

/** 页面已登录且位于 /files 时，进入草稿视图并折叠成虚拟项目。 */
export async function discoverDraftsOnPage(page) {
  const draftsEntry = page
    .getByRole("link", { name: /^(Drafts|草稿)$/i })
    .or(page.getByRole("button", { name: /^(Drafts|草稿)$/i }))
    .or(page.locator('a[href*="/drafts"]'))
    .or(page.getByText(/^(Drafts|草稿)$/i))
    .first();
  if (!(await draftsEntry.count())) throw new Error("没有找到 Figma 草稿入口");
  await draftsEntry.click();
  await page.waitForURL(/\/drafts(?:[/?#]|$)/, { timeout: 30000, waitUntil: "commit" });
  await waitForFileGrid(page);
  const files = await collectSupportedFiles(page, "drafts");

  return {
    id: draftProjectId,
    name: "草稿",
    teamId: draftTeamId,
    teamName: "个人空间",
    source: "drafts",
    files: files.map((file) => ({
      ...file,
      projectId: draftProjectId,
      projectName: "草稿",
      teamId: draftTeamId,
      teamName: "个人空间",
      source: "drafts",
      lastModified: "",
      thumbnailUrl: "",
    })),
  };
}

/** 页面已登录且位于 /files 时，进入最近视图收集直接共享文件（排除已知团队/草稿 key）。 */
export async function discoverSharedFilesOnPage(page, excludedFileKeys = []) {
  const recentsEntry = page
    .getByRole("link", { name: /^(Recents|最近)$/i })
    .or(page.getByRole("button", { name: /^(Recents|最近)$/i }))
    .or(page.locator('a[href*="/recents"]'))
    .or(page.getByText(/^(Recents|最近)$/i))
    .first();
  if (!(await recentsEntry.count())) throw new Error("没有找到 Figma 最近访问入口");
  await recentsEntry.click();
  // Figma 的 Recents 在部分账号中只切换客户端视图，不改变 URL；文件网格才是稳定事实。
  await page.waitForTimeout(500);
  await waitForFileGrid(page);
  const excluded = new Set(excludedFileKeys.map(String));
  const files = (await collectSupportedFiles(page, "shared")).filter((file) => !excluded.has(file.key));
  return {
    id: sharedProjectId,
    name: "直接共享",
    teamId: sharedTeamId,
    teamName: "与我共享",
    source: "shared",
    files: files.map((file) => ({
      ...file,
      projectId: sharedProjectId,
      projectName: "直接共享",
      teamId: sharedTeamId,
      teamName: "与我共享",
      source: "shared",
      lastModified: "",
      thumbnailUrl: "",
    })),
  };
}
