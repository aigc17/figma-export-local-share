/**
 * [INPUT]: 依赖 Node fs/path、workspaces 的 parseFigmaFileLink，接收已登录的 Playwright 页面
 * [OUTPUT]: 对外提供 extractPlanId、waitForFileGrid、collectSupportedFiles（滚动收集 Design/FigJam/Slides 文件）与 discoverTeamsFromDom（切换器/侧栏 fiber 扫描）
 * [POS]: figma-session 的页面级发现层：从 Figma 文件浏览器 DOM/React Fiber 中提取团队与可本地保存的三类文件事实，失败时落盘诊断截图
 *
 * [自指声明]
 * 1. 一旦我被更新，必须更新本文件 Header
 * 2. 影响外部接口则更新所属 CLAUDE.md
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import fs from "node:fs";
import path from "node:path";
import { parseFigmaFileLink } from "./workspaces.mjs";

const supportedEditorTypes = new Set(["figma", "figjam", "slides"]);

export function extractPlanId(url) {
  try {
    return new URL(url, "https://www.figma.com").pathname.match(/\/files\/(\d+)/)?.[1] || "";
  } catch {
    return "";
  }
}

export async function waitForFileGrid(page) {
  await page.waitForLoadState("domcontentloaded");
  await page.getByText("Loading", { exact: true }).waitFor({ state: "hidden", timeout: 60000 }).catch(() => {});
  await page.locator('[aria-label="Add to sidebar"]').first().waitFor({ timeout: 60000 }).catch(() => {});
}

export async function collectSupportedFiles(page, diagnosticName) {
  const discovered = new Map();
  const main = page.getByRole("main");
  let unchangedRounds = 0;
  for (let round = 0; round < 80 && unchangedRounds < 5; round += 1) {
    const links = await main.locator('a[href*="/design/"], a[href*="/board/"], a[href*="/slides/"], a[href*="/buzz/"], a[href*="/make/"], a[href*="/site/"]').evaluateAll((anchors) => anchors.map((anchor) => ({
      href: anchor.getAttribute("href") || "",
      label: anchor.getAttribute("aria-label") || anchor.getAttribute("title") || anchor.textContent || "",
    })));
    const previousSize = discovered.size;
    for (const link of links) {
      const file = parseFigmaFileLink(link.href, link.label);
      if (file && supportedEditorTypes.has(file.editorType)) discovered.set(file.key, file);
    }
    const cardFiles = await main.locator('button, [role="button"], [role="link"]').evaluateAll((elements) => {
      const results = [];
      const visitedFiles = new Set();
      const inspect = (value, depth, seen) => {
        if (!value || typeof value !== "object" || depth > 3 || seen.has(value)) return;
        seen.add(value);
        const key = value.key ?? value.fileKey ?? value.file_key;
        const name = value.name ?? value.fileName ?? value.file_name;
        const hasFileShape = value.editor_type || value.editorType || value.thumbnail_url || value.thumbnailUrl || value.last_modified || value.lastModified;
        if (key && name && hasFileShape && !visitedFiles.has(String(key))) {
          visitedFiles.add(String(key));
          results.push({ key: String(key), name: String(name), editorType: String(value.editor_type || value.editorType || value.file_type || "figma") });
        }
        for (const [property, child] of Object.entries(value)) {
          if (["children", "ownerDocument", "parentNode", "stateNode"].includes(property)) continue;
          inspect(child, depth + 1, seen);
        }
      };
      for (const element of elements) {
        const fiberKey = Object.keys(element).find((key) => key.startsWith("__reactFiber$"));
        let fiber = fiberKey ? element[fiberKey] : null;
        let hops = 0;
        while (fiber && hops < 12) {
          inspect(fiber.memoizedProps, 0, new Set());
          fiber = fiber.return;
          hops += 1;
        }
      }
      return results;
    });
    for (const file of cardFiles) {
      const editorTypes = { design: "figma", whiteboard: "figjam", board: "figjam", slides: "slides", presentation: "slides", figmake: "make", cooper: "buzz", sites: "site" };
      const editorType = editorTypes[file.editorType.toLowerCase()] || file.editorType.toLowerCase();
      if (supportedEditorTypes.has(editorType)) discovered.set(file.key, { ...file, editorType });
    }
    unchangedRounds = discovered.size === previousSize ? unchangedRounds + 1 : 0;
    await page.mouse.move(Math.max(1, Math.floor((page.viewportSize()?.width || 1200) * 0.72)), Math.max(1, Math.floor((page.viewportSize()?.height || 800) * 0.72)));
    await page.mouse.wheel(0, 2400);
    await page.waitForTimeout(350);
  }
  await page.keyboard.press("Home").catch(() => {});

  if (discovered.size === 0) {
    const diagnosticDirectory = path.resolve(".local");
    fs.mkdirSync(diagnosticDirectory, { recursive: true });
    await page.screenshot({ path: path.join(diagnosticDirectory, `${diagnosticName}-discovery.png`), fullPage: true });
    const diagnostics = await page.locator("body").evaluate((body) => ({
      url: globalThis.location.href,
      text: body.innerText.slice(0, 12000),
      links: [...body.querySelectorAll("a")].slice(0, 300).map((element) => ({ href: element.getAttribute("href"), text: element.textContent?.trim() })),
      buttons: [...body.querySelectorAll('[role="button"], button')].slice(0, 300).map((element) => ({ text: element.textContent?.trim(), label: element.getAttribute("aria-label") })),
    }));
    fs.writeFileSync(path.join(diagnosticDirectory, `${diagnosticName}-discovery.json`), JSON.stringify(diagnostics, null, 2));
  }
  return [...discovered.values()];
}

export async function discoverTeamsFromDom(page) {
  const planId = extractPlanId(page.url());
  const toTeamList = (teams) => {
    const seen = new Set();
    return (teams || []).flatMap((team) => {
      const id = String(team?.id || "").trim();
      const name = String(team?.name || "").trim();
      if (!/^\d+$/.test(id) || !name || seen.has(id)) return [];
      seen.add(id);
      return [{
        id,
        name,
        url: planId
          ? `https://www.figma.com/files/${planId}/team/${id}`
          : `https://www.figma.com/files/team/${id}`,
      }];
    });
  };

  // 新版文件浏览器：左上角当前空间（如「教育 ▾」）下拉就是完整团队列表。
  const switcherTeams = await discoverTeamsFromPlanSwitcher(page);
  if (switcherTeams.length > 0) return toTeamList(switcherTeams);

  const allTeamsButton = page.getByRole("button", {
    name: /^(All teams|全部团队|所有团队)$/i,
  }).or(page.getByRole("link", { name: /^(All teams|全部团队|所有团队)$/i }));
  if ((await allTeamsButton.count()) < 1) return [];

  await allTeamsButton.first().click();
  await page.getByRole("heading", { name: /^(All teams|全部团队|所有团队)$/i }).waitFor({ timeout: 30000 }).catch(() => {});
  await page.getByText("Loading", { exact: true }).waitFor({ state: "hidden", timeout: 60000 }).catch(() => {});
  await page.getByText("加载中", { exact: true }).waitFor({ state: "hidden", timeout: 60000 }).catch(() => {});
  const teamGroups = page.getByRole("main").getByRole("group");
  const groups = await teamGroups.evaluateAll((elements) =>
    elements.flatMap((element) => {
      const fiberKey = Object.keys(element).find((key) => key.startsWith("__reactFiber$"));
      let fiber = fiberKey ? element[fiberKey] : null;
      while (fiber) {
        const team = fiber.memoizedProps?.team;
        if (team && typeof team === "object") {
          const id = team.id ?? team.teamId ?? team.team_id;
          const name = team.name ?? team.teamName ?? team.team_name ?? element.getAttribute("aria-label");
          if (id && name) return [{ id: String(id), name: String(name) }];
        }
        fiber = fiber.return;
      }
      return [];
    }));
  return toTeamList(groups);
}

async function discoverTeamsFromPlanSwitcher(page) {
  // 更稳的路径：找包含当前团队名、可展开的按钮（aria-expanded 或带 chevron）。
  const candidates = page.locator('button[aria-haspopup="menu"], button[aria-expanded], button:has(svg)').filter({
    hasText: /.+/,
  });
  const count = await candidates.count().catch(() => 0);
  for (let index = 0; index < Math.min(count, 12); index += 1) {
    const button = candidates.nth(index);
    const label = ((await button.innerText().catch(() => "")) || "").trim();
    if (!label || label.length > 40) continue;
    if (/recents|community|search|create|drafts|最近|社区|搜索|创建|草稿|通知|help|设置/i.test(label)) continue;
    try {
      await button.click({ timeout: 2000 });
      await page.waitForTimeout(400);
      const teams = await page.evaluate(() => {
        /* eslint-disable no-undef -- browser context inside page.evaluate */
        const results = [];
        const seen = new Set();
        const visit = (value, depth, bag) => {
          if (!value || typeof value !== "object" || depth > 5 || bag.has(value)) return;
          bag.add(value);
          const id = value.id ?? value.teamId ?? value.team_id;
          const name = value.name ?? value.teamName ?? value.team_name;
          const looksTeam = id && name && (value.org_id !== undefined || value.team_id !== undefined || value.seat_type !== undefined || value.plan_key !== undefined || value.img_url !== undefined || value.subscription !== undefined || Object.prototype.hasOwnProperty.call(value, "org_id"));
          if (looksTeam && /^\d+$/.test(String(id)) && !seen.has(String(id))) {
            seen.add(String(id));
            results.push({ id: String(id), name: String(name) });
          }
          for (const [key, child] of Object.entries(value)) {
            if (["children", "ownerDocument", "parentNode", "stateNode", "containerInfo"].includes(key)) continue;
            visit(child, depth + 1, bag);
          }
        };
        const nodes = [...document.querySelectorAll('[role="menu"], [role="listbox"], [data-radix-menu-content], [data-radix-popper-content-wrapper], li, button, [role="menuitem"], [role="option"]')];
        for (const element of nodes.slice(0, 120)) {
          const fiberKey = Object.keys(element).find((key) => key.startsWith("__reactFiber$"));
          let fiber = fiberKey ? element[fiberKey] : null;
          let hops = 0;
          while (fiber && hops < 16) {
            visit(fiber.memoizedProps, 0, new Set());
            fiber = fiber.return;
            hops += 1;
          }
          const text = (element.getAttribute("aria-label") || element.textContent || "").trim();
          const href = element.getAttribute?.("href") || "";
          const teamMatch = href.match(/\/team\/(\d+)/) || href.match(/team_id=(\d+)/);
          if (teamMatch && text && text.length < 60) {
            const id = teamMatch[1];
            if (!seen.has(id)) {
              seen.add(id);
              results.push({ id, name: text.split("\n")[0].trim() });
            }
          }
        }
        return results;
        /* eslint-enable no-undef */
      });
      if (teams.length >= 1) {
        await page.keyboard.press("Escape").catch(() => {});
        return teams;
      }
      await page.keyboard.press("Escape").catch(() => {});
    } catch {
      await page.keyboard.press("Escape").catch(() => {});
    }
  }

  // 最后再试一次：不依赖点击，直接从侧栏 fiber 扫 team 对象。
  const sidebarTeams = await page.evaluate(() => {
    /* eslint-disable no-undef -- browser context inside page.evaluate */
    const results = [];
    const seen = new Set();
    const roots = [...document.querySelectorAll("nav, aside, [data-testid*=sidebar i], [class*=sidebar i]")].slice(0, 8);
    const visit = (value, depth, bag) => {
      if (!value || typeof value !== "object" || depth > 4 || bag.has(value)) return;
      bag.add(value);
      const id = value.id ?? value.teamId ?? value.team_id;
      const name = value.name ?? value.teamName ?? value.team_name;
      if (id && name && /^\d+$/.test(String(id)) && !seen.has(String(id))) {
        if (value.org_id !== undefined || value.img_url !== undefined || value.subscription !== undefined || value.team_id) {
          seen.add(String(id));
          results.push({ id: String(id), name: String(name) });
        }
      }
      for (const [key, child] of Object.entries(value)) {
        if (["children", "ownerDocument", "parentNode", "stateNode"].includes(key)) continue;
        visit(child, depth + 1, bag);
      }
    };
    for (const root of roots) {
      const fiberKey = Object.keys(root).find((key) => key.startsWith("__reactFiber$"));
      let fiber = fiberKey ? root[fiberKey] : null;
      let hops = 0;
      while (fiber && hops < 30) {
        visit(fiber.memoizedProps, 0, new Set());
        fiber = fiber.return;
        hops += 1;
      }
    }
    return results;
    /* eslint-enable no-undef */
  }).catch(() => []);
  return sidebarTeams;
}
