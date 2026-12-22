import { normaliseDetection, type DetectedProduct } from './detection';
import { parseGbpPrice } from './money';
import type { MinorUnits } from './types';

/**
 * Watchlist & price-alert state. Pure functions: every change returns a new
 * list, so the same rules apply whether the list lives in chrome.storage,
 * localStorage or (from Milestone 4) Supabase.
 */

export interface WatchlistItem {
  productId: string;
  addedAt: string;
  /** Target price in pence, or null when no alert is set. */
  targetPrice: MinorUnits | null;
  alertActive: boolean;
  /** When an alert notification was last sent (duplicate prevention). */
  lastNotifiedAt: string | null;
  /** The price that triggered the last notification. */
  lastNotifiedPrice: MinorUnits | null;
  /**
   * For a real product saved from a retailer page: what the page showed when it
   * was last seen. Null for catalogue (sample) products.
   */
  detected: DetectedProduct | null;
}

/** Watchlist id for a real product, e.g. "currys-10239123". Null if it has no product code. */
export function detectedProductId(d: DetectedProduct): string | null {
  const code = d.identifiers.retailerSku?.toLowerCase();
  const id = `${d.retailer.replace(/_/g, '-')}-${code ?? ''}`;
  return code && isValidProductId(id) ? id : null;
}

function storedDetection(raw: unknown, productId: string): DetectedProduct | null {
  const d = raw ? normaliseDetection({ status: 'product', product: raw }) : null;
  return d?.status === 'product' && detectedProductId(d.product) === productId ? d.product : null;
}

export interface ComparisonRecord {
  productId: string;
  viewedAt: string;
}

export const MAX_WATCHLIST_ITEMS = 100;
export const MAX_COMPARISON_HISTORY = 50;
const PRODUCT_ID = /^[a-z0-9][a-z0-9-]{0,99}$/;

export function isValidProductId(id: unknown): id is string {
  return typeof id === 'string' && PRODUCT_ID.test(id);
}

const isIso = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v));
const isPence = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;

/** Validate untrusted stored data. Invalid entries are dropped, not "fixed". */
export function normaliseWatchlist(raw: unknown): WatchlistItem[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: WatchlistItem[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    if (!isValidProductId(o.productId) || seen.has(o.productId) || !isIso(o.addedAt)) continue;
    seen.add(o.productId);
    out.push({
      productId: o.productId,
      addedAt: o.addedAt,
      targetPrice: isPence(o.targetPrice) ? o.targetPrice : null,
      alertActive: o.alertActive === true && isPence(o.targetPrice),
      lastNotifiedAt: isIso(o.lastNotifiedAt) ? o.lastNotifiedAt : null,
      lastNotifiedPrice: isPence(o.lastNotifiedPrice) ? o.lastNotifiedPrice : null,
      detected: storedDetection(o.detected, o.productId),
    });
    if (out.length >= MAX_WATCHLIST_ITEMS) break;
  }
  return out;
}

export function normaliseComparisonHistory(raw: unknown): ComparisonRecord[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (r): r is ComparisonRecord =>
        !!r && typeof r === 'object' && isValidProductId((r as ComparisonRecord).productId) && isIso((r as ComparisonRecord).viewedAt),
    )
    .map((r) => ({ productId: r.productId, viewedAt: r.viewedAt }))
    .slice(0, MAX_COMPARISON_HISTORY);
}

export function findItem(list: readonly WatchlistItem[], productId: string): WatchlistItem | undefined {
  return list.find((i) => i.productId === productId);
}

/** Add a product (no-op if already saved). Newest first. */
export function addToWatchlist(
  list: readonly WatchlistItem[],
  productId: string,
  now: Date,
  detected: DetectedProduct | null = null,
): WatchlistItem[] {
  if (!isValidProductId(productId)) throw new Error('Invalid product id');
  if (detected && detectedProductId(detected) !== productId) throw new Error('Product details do not match');
  if (findItem(list, productId)) return [...list];
  if (list.length >= MAX_WATCHLIST_ITEMS) throw new Error(`You can save up to ${MAX_WATCHLIST_ITEMS} products.`);
  return [
    {
      productId,
      addedAt: now.toISOString(),
      targetPrice: null,
      alertActive: false,
      lastNotifiedAt: null,
      lastNotifiedPrice: null,
      detected,
    },
    ...list,
  ];
}

/** Replace a saved product's details with a newer sighting. No-op if it isn't saved or isn't newer. */
export function refreshDetected(list: readonly WatchlistItem[], detected: DetectedProduct): WatchlistItem[] {
  const id = detectedProductId(detected);
  return list.map((i) =>
    i.productId === id && i.detected && Date.parse(detected.observedAt) > Date.parse(i.detected.observedAt)
      ? { ...i, detected }
      : i,
  );
}

export function removeFromWatchlist(list: readonly WatchlistItem[], productId: string): WatchlistItem[] {
  return list.filter((i) => i.productId !== productId);
}

/**
 * Set or clear the target price. Saves the product first if needed.
 * Changing the target resets duplicate-notification state, so the user is
 * alerted again for the new target.
 */
export function setTargetPrice(
  list: readonly WatchlistItem[],
  productId: string,
  target: MinorUnits | null,
  now: Date,
): WatchlistItem[] {
  if (target !== null && !isPence(target)) throw new Error('Invalid target price');
  const base = findItem(list, productId) ? [...list] : addToWatchlist(list, productId, now);
  return base.map((i) =>
    i.productId === productId
      ? { ...i, targetPrice: target, alertActive: target !== null, lastNotifiedAt: null, lastNotifiedPrice: null }
      : i,
  );
}

export function setAlertActive(list: readonly WatchlistItem[], productId: string, active: boolean): WatchlistItem[] {
  return list.map((i) =>
    i.productId === productId ? { ...i, alertActive: active && i.targetPrice !== null } : i,
  );
}

export type TargetValidation = { ok: true; value: MinorUnits } | { ok: false; message: string };

/** Validate a target price typed by the user. */
export function validateTargetPriceInput(input: string): TargetValidation {
  const trimmed = input.trim();
  if (trimmed === '') return { ok: false, message: 'Enter a target price.' };
  const parsed = parseGbpPrice(trimmed.startsWith('£') ? trimmed : `£${trimmed}`);
  if (!parsed.ok) {
    return {
      ok: false,
      message:
        parsed.error === 'out_of_range'
          ? 'Enter a price between £0.01 and £50,000.'
          : 'Enter a valid price, e.g. 249.99',
    };
  }
  return { ok: true, value: parsed.value.amount };
}

export function isTargetReached(item: Pick<WatchlistItem, 'targetPrice'>, currentPrice: MinorUnits | null): boolean {
  return item.targetPrice !== null && currentPrice !== null && currentPrice <= item.targetPrice;
}

/** Record that a product was compared. Re-viewing moves it to the top. */
export function recordComparison(
  history: readonly ComparisonRecord[],
  productId: string,
  now: Date,
): ComparisonRecord[] {
  if (!isValidProductId(productId)) return [...history];
  return [{ productId, viewedAt: now.toISOString() }, ...history.filter((h) => h.productId !== productId)].slice(
    0,
    MAX_COMPARISON_HISTORY,
  );
}
