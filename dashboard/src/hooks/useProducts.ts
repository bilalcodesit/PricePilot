import { useMemo } from 'react';
import {
  describeWatchlistItem,
  getProduct,
  recentChange,
  type ProductView,
  type WatchlistEntry,
  type WatchlistItem,
} from '@pricepilot/shared';
import { DATA_MODE } from '../config';

export interface ProductRow {
  productId: string;
  view: ProductView | null;
  change30: { change: number; changePct: number } | null;
}

/** Resolve product views (and 30-day movement) for a list of product ids. */
export function useProductRows(productIds: readonly string[]): ProductRow[] {
  const key = productIds.join(',');
  return useMemo(() => {
    const now = new Date();
    return productIds.map((productId) => {
      const r = getProduct(productId, DATA_MODE);
      const view = r.status === 'ok' ? r.view : null;
      return { productId, view, change30: view ? recentChange(view.history.points, 30, now) : null };
    });
  }, [key]);
}

export interface SavedRow extends WatchlistEntry {
  /** A real product saved from a shop's page, so there's no comparison or history yet. */
  isReal: boolean;
  change30: { change: number; changePct: number } | null;
}

/** Everything the watchlist screens show for each saved product. */
export function useSavedRows(items: readonly WatchlistItem[]): SavedRow[] {
  return useMemo(() => {
    const now = new Date();
    return items.map((item) => {
      const entry = describeWatchlistItem(item, DATA_MODE);
      return {
        ...entry,
        isReal: item.detected !== null,
        change30: entry.view ? recentChange(entry.view.history.points, 30, now) : null,
      };
    });
  }, [items]);
}
