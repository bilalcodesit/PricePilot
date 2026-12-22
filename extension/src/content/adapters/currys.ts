import { canonicalPageUrl } from '@pricepilot/shared';
import { currysReader } from '@pricepilot/extraction';
import type { RetailerAdapter } from './types';

/** The reading rules are shared with the local server. This only records that the shopper saw the page. */
export const currysAdapter: RetailerAdapter = {
  retailer: 'currys',

  isProductPage: (url) => currysReader.isProductPage(url),

  extract(doc, url, now) {
    const reading = currysReader.read(doc, url);
    if (reading.status === 'unreadable') return { status: 'unreadable', retailer: 'currys', reason: reading.reason };
    const { title, brand, identifiers, price, availability, confidence } = reading.product;
    return {
      status: 'product',
      product: {
        retailer: 'currys',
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
