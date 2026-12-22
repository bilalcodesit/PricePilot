import {
  STORAGE_KEYS,
  normaliseComparisonHistory,
  normaliseNotificationPrefs,
  normaliseWatchlist,
  type ComparisonRecord,
  type NotificationPrefs,
  type WatchlistItem,
} from '@pricepilot/shared';

/** Kept in the account when signed in. Everything else always stays on the device. */
export const SYNCED_KEYS = [STORAGE_KEYS.watchlist, STORAGE_KEYS.comparisonHistory, STORAGE_KEYS.notificationPrefs] as const;
export type SyncedKey = (typeof SYNCED_KEYS)[number];

export const isSyncedKey = (key: string): key is SyncedKey => (SYNCED_KEYS as readonly string[]).includes(key);

export type WatchlistFields = Pick<WatchlistItem, 'addedAt' | 'targetPrice' | 'alertActive' | 'detected'>;

/** Columns to read. Named, so a new column can't change what the app receives. */
export const WATCHLIST_COLUMNS =
  'product_id,added_at,target_price,alert_active,last_notified_at,last_notified_price,detected';
export const HISTORY_COLUMNS = 'product_id,viewed_at';
export const PREFS_COLUMNS = 'browser,email';

type Row = Record<string, unknown>;
const rows = (raw: unknown): Row[] => (Array.isArray(raw) ? raw.filter((r) => r && typeof r === 'object') : []);

/** Postgres writes "+00:00"; the app writes "Z". */
function iso(v: unknown): unknown {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isNaN(t) ? v : new Date(t).toISOString();
}

export function watchlistFromRows(raw: unknown): WatchlistItem[] {
  return normaliseWatchlist(
    rows(raw).map((r) => ({
      productId: r.product_id,
      addedAt: iso(r.added_at),
      targetPrice: r.target_price,
      alertActive: r.alert_active,
      lastNotifiedAt: iso(r.last_notified_at),
      lastNotifiedPrice: r.last_notified_price,
      detected: r.detected,
    })),
  );
}

/** Only the columns the app may write. When someone was notified is the server's to record. */
export function watchlistColumns(fields: Partial<WatchlistFields>): Row {
  const row: Row = {};
  if (fields.addedAt !== undefined) row.added_at = fields.addedAt;
  if (fields.targetPrice !== undefined) row.target_price = fields.targetPrice;
  if (fields.alertActive !== undefined) row.alert_active = fields.alertActive;
  if (fields.detected !== undefined) row.detected = fields.detected;
  return row;
}

export const watchlistRow = (item: WatchlistItem): Row => ({
  product_id: item.productId,
  ...watchlistColumns({
    addedAt: item.addedAt,
    targetPrice: item.targetPrice,
    alertActive: item.alertActive,
    detected: item.detected,
  }),
});

export const historyFromRows = (raw: unknown): ComparisonRecord[] =>
  normaliseComparisonHistory(rows(raw).map((r) => ({ productId: r.product_id, viewedAt: iso(r.viewed_at) })));

export const historyRow = (r: ComparisonRecord): Row => ({ product_id: r.productId, viewed_at: r.viewedAt });

/** Null when the account has no saved preferences yet. */
export function prefsFromRows(raw: unknown): NotificationPrefs | null {
  const row = rows(raw)[0];
  return row ? normaliseNotificationPrefs(row) : null;
}
