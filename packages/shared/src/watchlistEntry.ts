import { getProduct } from './productSource';
import type { ProductView } from './productView';
import { RETAILERS } from './retailers';
import type { DataMode, MinorUnits, PriceSource } from './types';
import type { WatchlistItem } from './watchlist';

/** A saved product, ready to display. One place decides this for every screen. */
export interface WatchlistEntry {
  item: WatchlistItem;
  /** Null when the product can't be shown in this mode. */
  title: string | null;
  /** e.g. "Currys" or "Best price: Currys". */
  retailerName: string | null;
  /** Price to compare with the target, in pence. */
  price: MinorUnits | null;
  source: PriceSource | null;
  /** When a page price was last seen. Real products only. */
  seenAt: string | null;
  /** The retailer page. Real products only. */
  url: string | null;
  /** Full comparison. Catalogue products only: real ones have none until Milestone 5. */
  view: ProductView | null;
}

export function describeWatchlistItem(item: WatchlistItem, mode: DataMode, now?: Date): WatchlistEntry {
  const d = item.detected;
  if (d) {
    return {
      item,
      title: d.title,
      retailerName: RETAILERS[d.retailer].name,
      price: d.price.amount,
      source: d.source,
      seenAt: d.observedAt,
      url: d.url,
      view: null,
    };
  }
  const r = getProduct(item.productId, mode, { now });
  const view = r.status === 'ok' ? r.view : null;
  return {
    item,
    title: view?.product.name ?? null,
    retailerName: view?.cheapest?.retailerName ?? null,
    price: view?.cheapest?.comparableAmount ?? null,
    source: view?.cheapest?.source ?? null,
    seenAt: null,
    url: null,
    view,
  };
}
