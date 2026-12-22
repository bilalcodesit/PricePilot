import { retailerFromUrl } from '@pricepilot/shared';
import { currysAdapter } from './currys';
import type { RetailerAdapter } from './types';

/**
 * To add a retailer: write its adapter, list it here and in
 * DETECTABLE_RETAILERS (shared), and add its domain to manifest.json.
 */
export const ADAPTERS: readonly RetailerAdapter[] = [currysAdapter];

export function adapterFor(url: string): RetailerAdapter | null {
  const id = retailerFromUrl(url)?.id;
  return ADAPTERS.find((a) => a.retailer === id) ?? null;
}
