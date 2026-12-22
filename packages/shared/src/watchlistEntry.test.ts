import { describe, expect, it } from 'vitest';
import type { DetectedProduct } from './detection';
import { addToWatchlist, detectedProductId, normaliseWatchlist, refreshDetected } from './watchlist';
import { describeWatchlistItem } from './watchlistEntry';

const now = new Date('2026-12-22T10:00:00Z');
const kettle: DetectedProduct = {
  retailer: 'currys',
  url: 'https://www.currys.co.uk/products/bosch-kettle-10111111.html',
  title: 'BOSCH Kettle',
  brand: 'BOSCH',
  identifiers: { retailerSku: '10111111' },
  price: { amount: 6499, currency: 'GBP' },
  availability: 'in_stock',
  confidence: 'high',
  source: 'user_observed',
  observedAt: '2026-12-22T09:00:00.000Z',
};
const ID = 'currys-10111111';

describe('saving real products', () => {
  it('builds an id from retailer and code', () => {
    expect(detectedProductId(kettle)).toBe(ID);
    expect(detectedProductId({ ...kettle, identifiers: {} })).toBeNull();
    expect(detectedProductId({ ...kettle, identifiers: { retailerSku: 'a b/c' } })).toBeNull();
  });
  it('survives being stored and read back', () => {
    const list = addToWatchlist([], ID, now, kettle);
    expect(normaliseWatchlist(JSON.parse(JSON.stringify(list)))).toEqual(list);
  });
  it('drops tampered details and details for another product', () => {
    const item = addToWatchlist([], ID, now, kettle)[0]!;
    for (const bad of [{ ...kettle, url: 'https://evil.com/x' }, { ...kettle, identifiers: { retailerSku: '9' } }, 'x']) {
      expect(normaliseWatchlist([{ ...item, detected: bad }])[0]!.detected).toBeNull();
    }
    expect(() => addToWatchlist([], 'currys-9', now, kettle)).toThrow();
  });
  it('only a newer sighting replaces the saved one', () => {
    const list = addToWatchlist([], ID, now, kettle);
    const at = (observedAt: string) => ({ ...kettle, price: { amount: 5999, currency: 'GBP' as const }, observedAt });
    expect(refreshDetected(list, at('2026-12-23T09:00:00.000Z'))[0]!.detected!.price.amount).toBe(5999);
    expect(refreshDetected(list, at('2026-12-21T09:00:00.000Z'))).toEqual(list);
  });
});

describe('describeWatchlistItem', () => {
  it('shows a real product in either mode, labelled as seen on page', () => {
    const item = addToWatchlist([], ID, now, kettle)[0]!;
    for (const mode of ['demo', 'live'] as const) {
      expect(describeWatchlistItem(item, mode)).toMatchObject({ title: 'BOSCH Kettle', price: 6499, source: 'user_observed', view: null });
    }
  });
  it('shows sample products in demo mode only', () => {
    const item = addToWatchlist([], 'sony-wh-1000xm5-black', now)[0]!;
    expect(describeWatchlistItem(item, 'demo')).toMatchObject({ source: 'demo', url: null });
    expect(describeWatchlistItem(item, 'live')).toMatchObject({ title: null, price: null });
  });
});
