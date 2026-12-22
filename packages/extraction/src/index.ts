import type { RetailerId } from '@pricepilot/shared';
import { currysReader } from './currys';
import { overclockersReader } from './overclockers';
import { scanReader } from './scan';
import type { PageReader } from './types';

export type { PageReader } from './types';
/** On its own so the extension's content script doesn't carry the other shops' readers. */
export { currysReader } from './currys';

/**
 * Null for a shop we can't read.
 *
 * Argos: it refuses automated visits, so we have never seen a real page and
 * won't guess at its layout. Adding it needs a real product page, saved from a
 * browser by the owner, to build and test a reader against.
 * Amazon: never read, by the owner's decision.
 */
export function readerFor(retailer: RetailerId): PageReader | null {
  switch (retailer) {
    case 'currys':
      return currysReader;
    case 'scan':
      return scanReader;
    case 'overclockers':
      return overclockersReader;
    case 'argos':
    case 'amazon_uk':
      return null;
  }
}
