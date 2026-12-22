import { useMemo } from 'react';
import { getProduct, recentChange, type ProductView } from '@pricepilot/shared';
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
