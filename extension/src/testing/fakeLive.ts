import type { LiveListingView, LiveProductView, PageProduct, RetailerId } from '@pricepilot/shared';

type Reading = NonNullable<LiveListingView['latest']>;

/** Made-up readings for tests, shaped like the local server's. */
export const reading = (pence: number, over: Partial<PageProduct & { checkedAt: string }> = {}): Reading => ({
  title: 'BOSCH Styline Jug Kettle', brand: 'Bosch', identifiers: {}, price: { amount: pence, currency: 'GBP' },
  deliveryCost: null, availability: 'in_stock', confidence: 'high', source: 'scraped', checkedAt: '2026-12-22T11:00:00.000Z', ...over,
});

export const listing = (id: string, retailer: RetailerId, over: Partial<LiveListingView> = {}): LiveListingView => ({
  id, retailer, url: `https://www.${retailer}.co.uk/products/${id}`, addedAt: '2026-12-22T09:00:00.000Z',
  latest: null, problem: null, match: 'unknown', stale: false, checking: false, ...over,
});

export const product = (listings: LiveListingView[], id = 'p1'): LiveProductView => ({
  id, name: null, brand: null, addedAt: '2026-12-22T09:00:00.000Z', target: null, listings, ranked: [], beforeDelivery: false, history: [],
});
