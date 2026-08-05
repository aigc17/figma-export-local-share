/**
 * [INPUT]: 依赖 node:test、断言库、系统临时目录与 fs-utils 的原子落盘接口
 * [OUTPUT]: 提供原子写内容/权限、临时文件不残留与损坏证据备份的回归验证
 * [POS]: server 落盘安全层的回归安全网
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { backupCorruptFile, writeFileAtomic } from "./fs-utils.mjs";

test("writeFileAtomic writes content with 0600 mode and leaves no temp files", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "figma-export-fsutils-"));
  const target = path.join(root, "nested", "config.json");

  writeFileAtomic(target, '{"ok":true}');
  assert.equal(fs.readFileSync(target, "utf8"), '{"ok":true}');
  assert.equal(fs.statSync(target).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(path.dirname(target)), ["config.json"]);

  writeFileAtomic(target, '{"ok":false}');
  assert.equal(fs.readFileSync(target, "utf8"), '{"ok":false}');
  fs.rmSync(root, { recursive: true, force: true });
});

test("backupCorruptFile preserves broken payload as .corrupt evidence", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "figma-export-fsutils-corrupt-"));
  const target = path.join(root, "cache.json");
  fs.writeFileSync(target, '{"half":');

  backupCorruptFile(target);
  assert.equal(fs.readFileSync(`${target}.corrupt`, "utf8"), '{"half":');

  // 源文件不存在时不抛错。
  backupCorruptFile(path.join(root, "missing.json"));
  fs.rmSync(root, { recursive: true, force: true });
});
