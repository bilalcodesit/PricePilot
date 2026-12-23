import { canonicalPageUrl } from '@pricepilot/shared';
import type { PageReader } from '@pricepilot/extraction';
import type { RetailerAdapter } from './types';

/** The reading rules are shared with the local server. This only records that the shopper saw the page. */
export function fromReader(reader: PageReader): RetailerAdapter {
  const { retailer } = reader;
  return {
    retailer,
    isProductPage: (url) => reader.isProductPage(url),
    extract(doc, url, now) {
      const reading = reader.read(doc, url);
      if (reading.status === 'unreadable') return { status: 'unreadable', retailer, reason: reading.reason };
      const { title, brand, identifiers, price, availability, confidence } = reading.product;
      return {
        status: 'product',
        product: {
          retailer,
          url: canonicalPageUrl(url.href),
          title,
          brand,
          identifiers,
          price,
          availability,
          confidence,
          source: 'user_observed',
          observedAt: now.toISOString(),
        },
      };
    },
  };
}
