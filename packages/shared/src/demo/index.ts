import { buildProductView, type ProductView } from '../productView';
import type { Product } from '../types';
import { createDemoCatalog, type DemoCatalog } from './catalog';

export { createDemoCatalog, type DemoCatalog } from './catalog';

/**
 * Convenience wrapper over the demo catalogue for the UI. Caches the
 * catalogue per calendar day so repeated calls are cheap.
 */
let cache: { day: string; catalog: DemoCatalog } | null = null;

export function getDemoCatalog(now: Date = new Date()): DemoCatalog {
  const day = now.toISOString().slice(0, 10);
  if (!cache || cache.day !== day) cache = { day, catalog: createDemoCatalog(now) };
  return cache.catalog;
}

export function listDemoProducts(now?: Date): Product[] {
  return getDemoCatalog(now).products;
}

/**
 * @param simulatePageView  When true, pretend the user is viewing the product
 *   on its demo "viewing" retailer (extension product view). When false, the
 *   view judges the best available price (dashboard, watchlists).
 */
export function getDemoProductView(productId: string, now?: Date, simulatePageView = false): ProductView | null {
  const catalog = getDemoCatalog(now);
  const product = catalog.products.find((p) => p.id === productId);
  if (!product) return null;
  return buildProductView({
    product,
    listings: catalog.listings,
    observations: catalog.observations,
    mode: 'demo',
    viewingRetailer: simulatePageView ? (catalog.viewingRetailer[productId] ?? null) : null,
  });
}
