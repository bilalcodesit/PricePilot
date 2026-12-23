import { DETECTABLE_RETAILERS, retailerFromUrl } from '@pricepilot/shared';
import { readerFor } from '@pricepilot/extraction';
import { fromReader } from './fromReader';
import type { RetailerAdapter } from './types';

/**
 * To add a retailer: write its reader (packages/extraction), list it in
 * DETECTABLE_RETAILERS (shared), and add its domain to manifest.json.
 */
export const ADAPTERS: readonly RetailerAdapter[] = DETECTABLE_RETAILERS.flatMap((id) => {
  const reader = readerFor(id);
  return reader ? [fromReader(reader)] : [];
});

export function adapterFor(url: string): RetailerAdapter | null {
  const id = retailerFromUrl(url)?.id;
  return ADAPTERS.find((a) => a.retailer === id) ?? null;
}
