import { describe, expect, it } from 'vitest';
import { dedupeListings, offerTotal, rankOffers } from './offers';
import type { RetailerListing } from './types';

const L = (over: Partial<RetailerListing> & Pick<RetailerListing, 'id' | 'retailer'>): RetailerListing => ({
  productId: 'p1',
  url: `https://www.example.com/${over.id}`,
  price: { amount: 10000, currency: 'GBP' },
  deliveryCost: { amount: 0, currency: 'GBP' },
  availability: 'in_stock',
  source: 'demo',
  lastVerifiedAt: '2026-12-09T10:00:00Z',
  ...over,
});

describe('offerTotal', () => {
  it('adds delivery to price', () => {
    expect(offerTotal({ price: { amount: 27900, currency: 'GBP' }, deliveryCost: { amount: 395, currency: 'GBP' } })).toEqual({
      amount: 28295,
      currency: 'GBP',
    });
  });

  it('is unknown (null) when delivery is unknown — not assumed free', () => {
    expect(offerTotal({ price: { amount: 27900, currency: 'GBP' }, deliveryCost: null })).toBeNull();
  });
});

describe('rankOffers', () => {
  it('ranks by total including delivery, not headline price', () => {
    const ranked = rankOffers([
      L({ id: 'a', retailer: 'scan', price: { amount: 27500, currency: 'GBP' }, deliveryCost: { amount: 999, currency: 'GBP' } }),
      L({ id: 'b', retailer: 'amazon_uk', price: { amount: 27900, currency: 'GBP' } }),
    ]);
    expect(ranked.map((r) => r.id)).toEqual(['b', 'a']);
    expect(ranked[0]!.isCheapest).toBe(true);
    expect(ranked[1]!.isCheapest).toBe(false);
  });

  it('never marks an out-of-stock listing as cheapest', () => {
    const ranked = rankOffers([
      L({ id: 'oos', retailer: 'scan', price: { amount: 5000, currency: 'GBP' }, availability: 'out_of_stock' }),
      L({ id: 'ok', retailer: 'currys', price: { amount: 9000, currency: 'GBP' } }),
    ]);
    expect(ranked[0]!.id).toBe('ok');
    expect(ranked[0]!.isCheapest).toBe(true);
    expect(ranked.find((r) => r.id === 'oos')!.isCheapest).toBe(false);
  });

  it('has no cheapest offer when nothing is buyable', () => {
    const ranked = rankOffers([L({ id: 'x', retailer: 'scan', availability: 'out_of_stock' })]);
    expect(ranked.some((r) => r.isCheapest)).toBe(false);
  });

  it('adds retailer display names', () => {
    expect(rankOffers([L({ id: 'x', retailer: 'overclockers' })])[0]!.retailerName).toBe('Overclockers UK');
  });
});

describe('dedupeListings', () => {
  it('removes duplicate listings, keeping the most recently verified', () => {
    const result = dedupeListings([
      L({ id: 'old', retailer: 'currys', url: 'https://www.currys.co.uk/products/X.html?ref=1', lastVerifiedAt: '2026-12-01T00:00:00Z' }),
      L({ id: 'new', retailer: 'currys', url: 'https://currys.co.uk/products/x.html', lastVerifiedAt: '2026-12-09T00:00:00Z' }),
      L({ id: 'other', retailer: 'argos', url: 'https://www.argos.co.uk/product/1' }),
    ]);
    expect(result.map((r) => r.id).sort()).toEqual(['new', 'other']);
  });
});
