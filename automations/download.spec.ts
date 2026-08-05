/**
 * [INPUT]: 依赖 Playwright test、files.json 下载清单、dotenv 下载策略与 setup 登录状态
 * [OUTPUT]: 对外提供按项目—文件展开的 CLI 批量下载测试与断点标记，按 editor_type 打开 Design/FigJam/Slides 对应路由
 * [POS]: automations 的原始 CLI 下载引擎，保持三类可本地保存产品的向后兼容，GUI 则由 server/download-manager 承载状态机
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import { test } from "@playwright/test";
import fs from "node:fs";
import dotenv from "dotenv";

dotenv.config();

const allProjects = JSON.parse(
  fs.readFileSync("files.json", { encoding: "utf-8" }),
);

let limit = Infinity;
const limitIdx = process.argv.indexOf("-limit");
if (limitIdx !== -1 && process.argv[limitIdx + 1]) {
  limit = parseInt(process.argv[limitIdx + 1], 10);
}

const isForce = process.env.FORCE === "true";

const projectsToDownload = [];
let scheduledCount = 0;

function fileUrl(file: any) {
  const route = file.editor_type === "figjam"
    ? "board"
    : file.editor_type === "slides"
      ? "slides"
      : "design";
  return `https://www.figma.com/${route}/${encodeURIComponent(file.key)}/`;
}

for (const project of allProjects) {
  const pendingFiles = project.files.filter((file: any) => isForce || !file.downloaded);
  if (pendingFiles.length === 0 || scheduledCount >= limit) {
    continue;
  }

  const filesForThisProject = pendingFiles.slice(0, limit - scheduledCount);
  projectsToDownload.push({
    ...project,
    files: filesForThisProject,
  });
  scheduledCount += filesForThisProject.length;
}

for (const project of projectsToDownload) {
  const projectName = project.name || "Drafts";
  const teamId = project.team_id || null;

  test.describe(`project: ${projectName} (${project.id})`, () => {
    for (const file of project.files) {
      test(`file: ${file.name} (${file.key})`, async ({ page }) => {
        await page.goto(fileUrl(file));

        // Dismiss "Need to use the desktop app or installed fonts?" dialog if it appears
        await page.getByRole("button", { name: "Close" }).click({ timeout: 5000 }).catch(() => {});

        const downloadPromise = page.waitForEvent("download");

        await page.locator("[data-tooltip='main-menu']").click();
        await page.locator("[aria-controls^='mainMenu.file-menu']").click();
        await page.getByText("Save local copy…", { exact: true }).click();

        const download = await downloadPromise;
        const suggestedFilename = download.suggestedFilename();
        const filename = suggestedFilename.match(/.*(?=\.[\w\d]+)/)![0];
        const extension = suggestedFilename.replace(filename + ".", "");
        await download.saveAs(
          `${process.env.DOWNLOAD_PATH!}/${teamId ? teamId + "/" : ""}${projectName} (${project.id})/${filename} (${file.key}).${extension}`,
        );

        // Update the original object reference
        const originalProject = allProjects.find(
          (p: any) => p.id === project.id,
        );
        const originalFile = originalProject.files.find(
          (f: any) => f.key === file.key,
        );
        originalFile.downloaded = true;

        fs.writeFileSync("files.json", JSON.stringify(allProjects, null, 2));

        await page.waitForTimeout(Number(process.env.WAIT_TIMEOUT) || 10000);
      });
    }
  });
}
