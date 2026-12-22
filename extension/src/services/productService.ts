import { isValidProductId } from '@pricepilot/shared';

// Product data access is shared with the dashboard — see
// packages/shared/src/productSource.ts.
export { getProduct, listBrowsableProducts, type ProductResult } from '@pricepilot/shared';

/** The product currently shown in the popup/side panel. */
export interface ActiveProduct {
  productId: string;
}

export function normaliseActiveProduct(raw: unknown): ActiveProduct | null {
  if (!raw || typeof raw !== 'object') return null;
  const id = (raw as Record<string, unknown>).productId;
  return isValidProductId(id) ? { productId: id } : null;
}
