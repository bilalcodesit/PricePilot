import {
  MAX_COMPARISON_HISTORY,
  STORAGE_KEYS,
  normaliseComparisonHistory,
  normaliseNotificationPrefs,
  normaliseWatchlist,
  type ComparisonRecord,
  type NotificationPrefs,
  type WatchlistItem,
} from '@pricepilot/shared';
import type { SyncedKey, WatchlistFields } from './rows';

/**
 * The app saves whole lists. These functions work out what actually changed, so
 * only that is sent and two devices editing different things don't undo each
 * other. Each change is one request, so it either fully happens or doesn't.
 */
export type Change =
  | { type: 'addItems'; items: WatchlistItem[] }
  | { type: 'patchItem'; productId: string; fields: Partial<WatchlistFields> }
  | { type: 'removeItems'; productIds: string[] }
  | { type: 'recordViews'; records: ComparisonRecord[] }
  | { type: 'removeViews'; productIds: string[] }
  | { type: 'clearHistory' }
  | { type: 'savePrefs'; prefs: Partial<NotificationPrefs> };

export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function normaliseFor(key: SyncedKey, raw: unknown): unknown {
  if (key === STORAGE_KEYS.watchlist) return normaliseWatchlist(raw);
  if (key === STORAGE_KEYS.comparisonHistory) return normaliseComparisonHistory(raw);
  return normaliseNotificationPrefs(raw);
}

function watchlistChanges(base: WatchlistItem[], next: WatchlistItem[]): Change[] {
  const before = new Map(base.map((i) => [i.productId, i]));
  const kept = new Set(next.map((i) => i.productId));
  const changes: Change[] = [];

  // Removals first, so swapping a product works when the list is full.
  const productIds = base.filter((i) => !kept.has(i.productId)).map((i) => i.productId);
  if (productIds.length) changes.push({ type: 'removeItems', productIds });

  for (const item of next) {
    const old = before.get(item.productId);
    if (!old) continue;
    const fields: Partial<WatchlistFields> = {};
    if (old.addedAt !== item.addedAt) fields.addedAt = item.addedAt;
    if (old.targetPrice !== item.targetPrice) {
      // Always together: an active alert without a target is refused.
      fields.targetPrice = item.targetPrice;
      fields.alertActive = item.alertActive;
    } else if (old.alertActive !== item.alertActive) {
      fields.alertActive = item.alertActive;
    }
    if (!same(old.detected, item.detected)) fields.detected = item.detected;
    if (Object.keys(fields).length) changes.push({ type: 'patchItem', productId: item.productId, fields });
  }

  const items = next.filter((i) => !before.has(i.productId));
  if (items.length) changes.push({ type: 'addItems', items });
  return changes;
}

function historyChanges(base: ComparisonRecord[], next: ComparisonRecord[]): Change[] {
  // "Clear history" means all of it, including views from another device that
  // this one hasn't heard about yet.
  if (next.length === 0) return [{ type: 'clearHistory' }];

  const before = new Map(base.map((r) => [r.productId, r.viewedAt]));
  const kept = new Set(next.map((r) => r.productId));
  const changes: Change[] = [];
  const productIds = base.filter((r) => !kept.has(r.productId)).map((r) => r.productId);
  // A full list dropping its oldest is the 50 limit, which the account applies itself.
  if (productIds.length && next.length < MAX_COMPARISON_HISTORY) changes.push({ type: 'removeViews', productIds });
  const records = next.filter((r) => before.get(r.productId) !== r.viewedAt);
  if (records.length) changes.push({ type: 'recordViews', records });
  return changes;
}

/** `base` is what the caller had read. Null for preferences means "send every setting". */
export function changesBetween(key: SyncedKey, base: unknown, next: unknown): Change[] {
  if (key === STORAGE_KEYS.watchlist) return watchlistChanges(normaliseWatchlist(base), normaliseWatchlist(next));
  if (key === STORAGE_KEYS.comparisonHistory) {
    return historyChanges(normaliseComparisonHistory(base), normaliseComparisonHistory(next));
  }
  const after = normaliseNotificationPrefs(next);
  const before = base === null ? null : normaliseNotificationPrefs(base);
  const prefs: Partial<NotificationPrefs> = {};
  if (before?.browser !== after.browser) prefs.browser = after.browser;
  if (before?.email !== after.email) prefs.email = after.email;
  return Object.keys(prefs).length ? [{ type: 'savePrefs', prefs }] : [];
}

/** Make the same change to a stored list, keeping everything it doesn't mention. */
export function applyChange(key: SyncedKey, current: unknown, change: Change): unknown {
  const list = () => normaliseWatchlist(current);
  const history = () => normaliseComparisonHistory(current);
  switch (change.type) {
    case 'addItems': {
      const added = new Set(change.items.map((i) => i.productId));
      return [...change.items, ...list().filter((i) => !added.has(i.productId))];
    }
    case 'patchItem':
      return list().map((i) => {
        if (i.productId !== change.productId) return i;
        // Same as the database: a new target forgets the old notification.
        const reset =
          change.fields.targetPrice !== undefined && change.fields.targetPrice !== i.targetPrice
            ? { lastNotifiedAt: null, lastNotifiedPrice: null }
            : {};
        return { ...i, ...change.fields, ...reset };
      });
    case 'removeItems':
      return list().filter((i) => !change.productIds.includes(i.productId));
    case 'recordViews': {
      const seen = new Set(change.records.map((r) => r.productId));
      return [...change.records, ...history().filter((r) => !seen.has(r.productId))]
        .sort((a, b) => Date.parse(b.viewedAt) - Date.parse(a.viewedAt))
        .slice(0, MAX_COMPARISON_HISTORY);
    }
    case 'removeViews':
      return history().filter((r) => !change.productIds.includes(r.productId));
    case 'clearHistory':
      return [];
    case 'savePrefs':
      return { ...(normaliseFor(key, current) as NotificationPrefs), ...change.prefs };
  }
}
