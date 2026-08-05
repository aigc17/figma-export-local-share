/**
 * [INPUT]: 依赖浏览器时间、清单 refreshedAt / refreshedAtBySource 与空间 teamIds
 * [OUTPUT]: 对外提供分源新鲜度判定、默认 24 小时复用窗口与缓存更新时间文案
 * [POS]: lib 的清单刷新策略边界；只按当前空间判定是否需要抓取，避免全账号扫队触发风控
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import { formatDate } from "./labels";

/** 空间级缓存默认 24 小时内复用；用户可手动刷新。 */
export const INVENTORY_FRESHNESS_MS = 24 * 60 * 60 * 1000;

export function isInventoryFresh(refreshedAt: string | null | undefined, now = Date.now()) {
  if (!refreshedAt) return false;
  const refreshedTime = new Date(refreshedAt).getTime();
  return Number.isFinite(refreshedTime)
    && refreshedTime <= now
    && now - refreshedTime < INVENTORY_FRESHNESS_MS;
}

/** 取多个源里最旧的时间戳；任一源缺失则返回 null（视为未抓全）。 */
export function oldestSourceStamp(sourceIds: string[], refreshedAtBySource: Record<string, string> | null | undefined) {
  const map = refreshedAtBySource || {};
  if (!sourceIds.length) return null;
  let oldest: string | null = null;
  let oldestMs = Number.POSITIVE_INFINITY;
  for (const sourceId of sourceIds) {
    const stamp = map[String(sourceId)];
    if (!stamp) return null;
    const ms = new Date(stamp).getTime();
    if (!Number.isFinite(ms)) return null;
    if (ms < oldestMs) {
      oldestMs = ms;
      oldest = stamp;
    }
  }
  return oldest;
}

export function isSpaceInventoryFresh(
  sourceIds: string[],
  refreshedAtBySource: Record<string, string> | null | undefined,
  now = Date.now(),
) {
  return isInventoryFresh(oldestSourceStamp(sourceIds, refreshedAtBySource), now);
}

export function inventoryUpdatedLabel(refreshedAt: string | null | undefined) {
  return refreshedAt ? `列表更新于 ${formatDate(refreshedAt)}` : "尚未拉取列表";
}
