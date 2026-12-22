import { getDemoProductView, listDemoProducts } from './demo';
import type { ProductView } from './productView';
import type { DataMode, Product } from './types';
import { isValidProductId } from './watchlist';

/**
 * Single entry point for product data used by the extension and dashboard.
 *
 * Demo mode: the built-in sample catalogue.
 * Live mode: will query the PricePilot backend (Milestones 4–5). Until then it
 * reports that live data is unavailable — it NEVER falls back to demo data.
 */
export type ProductResult =
  | { status: 'ok'; view: ProductView }
  | { status: 'not_found' }
  | { status: 'live_unavailable' };

/**
 * `context`:
 *  - 'catalog' (default): judge the best available price — dashboard, watchlists.
 *  - 'page': judge the offer on the retailer page the user is viewing — extension product view.
 */
export function getProduct(
  productId: string,
  mode: DataMode,
  opts: { now?: Date; context?: 'catalog' | 'page' } = {},
): ProductResult {
  if (!isValidProductId(productId)) return { status: 'not_found' };
  if (mode === 'live') return { status: 'live_unavailable' };
  const view = getDemoProductView(productId, opts.now, opts.context === 'page');
  return view ? { status: 'ok', view } : { status: 'not_found' };
}

export function listBrowsableProducts(mode: DataMode, now?: Date): Product[] {
  return mode === 'demo' ? listDemoProducts(now) : [];
}
