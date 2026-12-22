import type { PageDetection, RetailerId } from '@pricepilot/shared';

/**
 * One adapter per retailer. Adapters only read the page; they never change it,
 * click anything, or make network requests.
 */
export interface RetailerAdapter {
  readonly retailer: RetailerId;
  isProductPage(url: URL): boolean;
  /** Read the product. Must return `unreadable` rather than guess. */
  extract(doc: Document, url: URL, now: Date): PageDetection;
}
