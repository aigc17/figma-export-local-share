/**
 * [INPUT]: 依赖 node:test、AccessController 与内存缓存桩
 * [OUTPUT]: 验证同账号自动解锁、无破坏复验、跨账号拒绝、显式换号清理旧缓存与无效 Token 锁定
 * [POS]: server 的身份—缓存绑定回归测试，守住公司清单不能跨账号自动展示的边界
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import assert from "node:assert/strict";
import test from "node:test";
import { AccessController } from "./access-control.mjs";

function createController({ currentId = "user-1", ownerId = "user-1", hasData = true } = {}) {
  let resetCount = 0;
  const controller = new AccessController({
    getAccessToken: () => "saved-token",
    getCacheState: () => ({ ownerId, teams: hasData ? [{ id: "1" }] : [], projects: [] }),
    resetAccountCaches: async () => { resetCount += 1; },
    validateIdentity: async () => ({ id: currentId, email: "user@example.com", handle: "User" }),
  });
  return { controller, getResetCount: () => resetCount };
}

test("startup unlocks only when the validated identity owns the cache", async () => {
  const { controller, getResetCount } = createController();
  assert.equal((await controller.initialize()).status, "unlocked");
  assert.equal(controller.requireUnlocked().id, "user-1");
  assert.equal(getResetCount(), 0);
});

test("startup stays locked when another identity owns the cache", async () => {
  const { controller, getResetCount } = createController({ currentId: "user-2" });
  const state = await controller.initialize();
  assert.equal(state.status, "locked");
  assert.match(state.reason, /不一致/);
  assert.equal(getResetCount(), 0);
  assert.throws(() => controller.requireUnlocked(), /不一致/);
});

test("explicit verification clears mismatched or legacy cache before unlocking", async () => {
  const mismatched = createController({ currentId: "user-2" });
  assert.equal((await mismatched.controller.verifyForEntry()).status, "unlocked");
  assert.equal(mismatched.getResetCount(), 1);

  const legacy = createController({ ownerId: null });
  assert.equal((await legacy.controller.verifyForEntry()).status, "unlocked");
  assert.equal(legacy.getResetCount(), 1);
});

test("saved identity verification never clears a mismatched cache", async () => {
  const mismatched = createController({ currentId: "user-2" });
  const state = await mismatched.controller.verifySavedIdentity();
  assert.equal(state.status, "locked");
  assert.match(state.reason, /不一致/);
  assert.equal(mismatched.getResetCount(), 0);
});

test("invalid saved token keeps the service locked", async () => {
  const controller = new AccessController({
    getAccessToken: () => "expired",
    getCacheState: () => ({ ownerId: "user-1", teams: [], projects: [] }),
    resetAccountCaches: async () => {},
    validateIdentity: async () => { throw new Error("Token 已失效"); },
  });
  assert.deepEqual(await controller.initialize(), { status: "locked", reason: "Token 已失效", identity: null });
});
