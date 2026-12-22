import type { RetailerId } from '@pricepilot/shared';
import type { PageReader } from './types';

export type { PageReader } from './types';

/** Null for a shop we can't read yet. */
export function readerFor(_retailer: RetailerId): PageReader | null {
  return null;
}
