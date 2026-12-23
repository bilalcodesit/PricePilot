import type { PageReading, RetailerId } from '@pricepilot/shared';

/** One per shop. Readers only look at the page they are given. */
export interface PageReader {
  readonly retailer: RetailerId;
  isProductPage(url: URL): boolean;
  /** Must return `unreadable` rather than guess. */
  read(doc: Document, url: URL): PageReading;
}
