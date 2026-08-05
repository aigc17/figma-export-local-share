/**
 * [INPUT]: 依赖 node:test、断言库与 figma-api 的清单聚合能力
 * [OUTPUT]: 提供 PAT 身份校验、网络错误翻译、429 退避重试、项目分支展开、单项目 403 隔离与多团队渐进聚合的回归验证
 * [POS]: server 的 API 契约与容错测试，守住“底层异常可理解、部分成功优于全量失败”的边界
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import assert from "node:assert/strict";
import test from "node:test";
import { loadProjectInventory, loadTeamInventory, loadTeamsInventory, translateFigmaApiError, validateAccessToken } from "./figma-api.mjs";

test("translateFigmaApiError turns common English token failures into Chinese", () => {
  assert.equal(translateFigmaApiError("Token expired", 403), "Access Token 已过期，请到 Figma 重新生成后粘贴");
  assert.equal(translateFigmaApiError("Invalid token", 403), "Access Token 无效，请检查是否完整复制");
  assert.equal(translateFigmaApiError("", 401), "Access Token 无效或已过期，请重新生成后粘贴");
  assert.equal(translateFigmaApiError("You don't seem to have permission to do that.", 403), "当前 Token 没有权限访问该资源");
  assert.equal(translateFigmaApiError("已经是中文提示", 500), "已经是中文提示");
});

test("validateAccessToken returns the normalized Figma identity", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert.ok(url.endsWith("/me"));
    return Response.json({ id: 42, email: "linus@example.com", handle: "Linus" });
  };

  try {
    assert.deepEqual(await validateAccessToken("token"), { id: "42", email: "linus@example.com", handle: "Linus" });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("validateAccessToken translates low-level fetch failures", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new TypeError("fetch failed");
  };

  try {
    await assert.rejects(validateAccessToken("token"), (error) => {
      assert.equal(error.status, 502);
      assert.equal(error.message, "无法连接 Figma 官方 API，请检查网络或代理后重试");
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("validateAccessToken translates request timeouts", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    const error = new Error("request timed out");
    error.name = "TimeoutError";
    throw error;
  };

  try {
    await assert.rejects(validateAccessToken("token"), (error) => {
      assert.equal(error.status, 504);
      assert.equal(error.message, "连接 Figma 官方 API 超时，请检查网络或代理后重试");
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("validateAccessToken translates expired token responses into Chinese", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ err: "Token expired" }, { status: 403 });

  try {
    await assert.rejects(validateAccessToken("token"), (error) => {
      assert.equal(error.status, 403);
      assert.equal(error.message, "Access Token 已过期，请到 Figma 重新生成后粘贴");
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("validateAccessToken retries 429 with retry-after and succeeds", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    // retry-after: 0 让测试即时重试，验证的是“重试发生”而非等待时长。
    if (calls < 3) return Response.json({ err: "Rate limit exceeded" }, { status: 429, headers: { "retry-after": "0" } });
    return Response.json({ id: 42, email: "linus@example.com", handle: "Linus" });
  };

  try {
    assert.deepEqual(await validateAccessToken("token"), { id: "42", email: "linus@example.com", handle: "Linus" });
    assert.equal(calls, 3);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("validateAccessToken surfaces 429 after retries are exhausted", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return Response.json({ err: "Rate limit exceeded" }, { status: 429, headers: { "retry-after": "0" } });
  };

  try {
    await assert.rejects(validateAccessToken("token"), (error) => {
      assert.equal(error.status, 429);
      assert.equal(error.message, "Figma 请求过于频繁，请稍后再试");
      return true;
    });
    assert.equal(calls, 5);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("loadProjectInventory retries a single project without listing the team", async () => {
  const originalFetch = globalThis.fetch;
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    if (String(url).includes("/projects/blocked/files")) {
      return Response.json({ files: [{ key: "recovered", name: "已恢复", editor_type: "figma", last_modified: "2026-08-03" }] });
    }
    return Response.json({ err: "unexpected" }, { status: 500 });
  };

  try {
    const result = await loadProjectInventory({ teamId: "123", projectId: "blocked", projectName: "受限" }, "token");
    assert.equal(result.projects.length, 1);
    assert.equal(result.projects[0].id, "blocked");
    assert.equal(result.projects[0].files[0].key, "recovered");
    assert.deepEqual(result.warnings, []);
    assert.equal(urls.some((url) => url.includes("/teams/")), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("loadTeamInventory skips inaccessible projects without dropping readable files", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (url.endsWith("/teams/123/projects")) {
      return Response.json({ projects: [{ id: "readable", name: "可读" }, { id: "blocked", name: "受限" }] });
    }
    if (url.endsWith("/projects/readable/files?branch_data=true")) {
      return Response.json({ files: [{ key: "file-key", name: "文件", last_modified: "2026-07-30" }] });
    }
    return Response.json({ err: "You don't seem to have permission to do that." }, { status: 403 });
  };

  try {
    const result = await loadTeamInventory("123", "token");
    assert.equal(result.projects.length, 1);
    assert.equal(result.projects[0].files[0].key, "file-key");
    assert.deepEqual(result.warnings, [{
      teamId: "123",
      projectId: "blocked",
      projectName: "受限",
      status: 403,
      message: "当前 Token 没有权限访问该资源",
    }]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("loadTeamsInventory merges projects from every selected team", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const teamMatch = url.match(/\/teams\/(\d+)\/projects$/);
    if (teamMatch) {
      return Response.json({ projects: [{ id: `project-${teamMatch[1]}`, name: `团队 ${teamMatch[1]}` }] });
    }
    const projectMatch = url.match(/\/projects\/project-(\d+)\/files\?branch_data=true$/);
    return Response.json({ files: [{ key: `file-${projectMatch[1]}`, name: "文件", last_modified: "2026-07-30" }] });
  };

  try {
    const result = await loadTeamsInventory(["100", "200"], "token");
    assert.deepEqual(result.projects.map((project) => project.teamId), ["100", "200"]);
    assert.deepEqual(result.projects.flatMap((project) => project.files.map((file) => file.key)), ["file-100", "file-200"]);
    assert.deepEqual(result.warnings, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("loadTeamsInventory reports usable projects after each completed batch", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const teamMatch = url.match(/\/teams\/(\d+)\/projects$/);
    if (teamMatch) return Response.json({ projects: [{ id: `project-${teamMatch[1]}`, name: `团队 ${teamMatch[1]}` }] });
    const projectMatch = url.match(/\/projects\/project-(\d+)\/files\?branch_data=true$/);
    return Response.json({ files: [{ key: `file-${projectMatch[1]}`, name: "文件", last_modified: "2026-07-30" }] });
  };

  try {
    const reports = [];
    await loadTeamsInventory(["100", "200", "300", "400"], "token", (progress) => reports.push(progress));
    assert.deepEqual(reports.map((report) => report.completedTeams), [0, 3, 4]);
    assert.deepEqual(reports[1].projects.map((project) => project.teamId), ["100", "200", "300"]);
    assert.deepEqual(reports[2].projects.map((project) => project.teamId), ["100", "200", "300", "400"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("loadTeamInventory includes file branches as downloadable entries", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (url.endsWith("/teams/123/projects")) return Response.json({ projects: [{ id: "project", name: "项目" }] });
    return Response.json({ files: [{
      key: "main",
      name: "主文件",
      editor_type: "figma",
      last_modified: "2026-07-30",
      branches: [{ key: "branch", name: "方案 A", last_modified: "2026-07-31" }],
    }] });
  };

  try {
    const result = await loadTeamInventory("123", "token");
    assert.deepEqual(result.projects[0].files.map((file) => [file.key, file.name]), [
      ["main", "主文件"],
      ["branch", "主文件 / 方案 A"],
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("loadTeamInventory includes Design, FigJam and Slides while excluding unsupported products", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => url.endsWith("/teams/123/projects")
    ? Response.json({ projects: [{ id: "project", name: "项目" }] })
    : Response.json({ files: [
      { key: "design", name: "Design", editor_type: "figma" },
      { key: "jam", name: "Jam", editor_type: "figjam" },
      { key: "slides", name: "Slides", editor_type: "slides" },
      { key: "make", name: "Make", editor_type: "figmake" },
    ] });

  try {
    const result = await loadTeamInventory("123", "token");
    assert.deepEqual(result.projects[0].files.map((file) => file.key), ["design", "jam", "slides"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
