import { describe, expect, it } from 'vitest';
import { buildProductView } from './productView';
import { createDemoCatalog, getDemoProductView } from './demo';
import type { PriceObservation, RetailerListing } from './types';

const now = new Date('2026-12-09T12:00:00Z');

describe('demo catalogue', () => {
  const catalog = createDemoCatalog(now);

  it('labels every listing and observation as demo data', () => {
    expect(catalog.listings.every((l) => l.source === 'demo')).toBe(true);
    expect(catalog.observations.every((o) => o.source === 'demo')).toBe(true);
  });

  it('is deterministic for the same date', () => {
    const again = createDemoCatalog(now);
    expect(again.listings.map((l) => l.price.amount)).toEqual(catalog.listings.map((l) => l.price.amount));
  });

  it("listing prices equal each listing's latest observation", () => {
    for (const l of catalog.listings) {
      const latest = catalog.observations.filter((o) => o.listingId === l.id).at(-1)!;
      expect(latest.price.amount).toBe(l.price.amount);
    }
  });

  it('uses only supported-retailer HTTPS URLs', () => {
    for (const l of catalog.listings) expect(l.url).toMatch(/^https:\/\/www\.(amazon|currys|argos|scan|overclockers)\.co\.uk\//);
  });

  it('covers all three categories', () => {
    expect(new Set(catalog.products.map((p) => p.category))).toEqual(new Set(['headphones', 'monitors', 'pc_components']));
  });
});

describe('buildProductView', () => {
  it('builds a full view for a demo product', () => {
    const v = getDemoProductView('sony-wh-1000xm5-black', now, true)!;
    expect(v.offers.length).toBe(3);
    expect(v.cheapest).not.toBeNull();
    expect(v.viewing?.retailer).toBe('currys');
    expect(v.history.sufficient).toBe(true);
    expect(v.dealScore.score).not.toBeNull();
  });

  it('without a viewed page, judges the best available price', () => {
    const v = getDemoProductView('amd-ryzen-7-7800x3d', now)!;
    expect(v.viewing).toBeNull();
    expect(v.saving).toBeNull();
    // The deal score must describe the cheapest offer, so it can never be
    // "more expensive than" another retailer.
    expect(v.dealScore.reasons.some((r) => r.text.includes('more than'))).toBe(false);
  });

  it('flags short history (tracking recently started)', () => {
    const v = getDemoProductView('bose-quietcomfort-ultra-headphones-black', now)!;
    expect(v.history.sufficient).toBe(false);
    expect(v.history.stats!.count).toBe(5);
  });

  it('never marks the out-of-stock listing as cheapest', () => {
    const v = getDemoProductView('samsung-odyssey-g7-32-ls32bg700', now)!;
    const scan = v.offers.find((o) => o.retailer === 'scan')!;
    expect(scan.availability).toBe('out_of_stock');
    expect(scan.isCheapest).toBe(false);
  });

  it('returns null for unknown products', () => {
    expect(getDemoProductView('does-not-exist', now)).toBeNull();
  });

  it('live mode never shows demo data, even if it is passed in', () => {
    const catalog = createDemoCatalog(now);
    const v = buildProductView({
      product: catalog.products[0]!,
      listings: catalog.listings,
      observations: catalog.observations,
      mode: 'live',
    });
    expect(v.offers).toEqual([]);
    expect(v.history.points).toEqual([]);
    expect(v.dealScore.score).toBeNull();
  });

  it('demo mode never shows live data', () => {
    const product = createDemoCatalog(now).products[0]!;
    const listing: RetailerListing = {
      id: 'l1',
      productId: product.id,
      retailer: 'currys',
      url: 'https://www.currys.co.uk/x',
      price: { amount: 10000, currency: 'GBP' },
      deliveryCost: null,
      availability: 'in_stock',
      source: 'live',
      lastVerifiedAt: now.toISOString(),
    };
    const obs: PriceObservation = {
      id: 'o1',
      listingId: 'l1',
      price: { amount: 10000, currency: 'GBP' },
      availability: 'in_stock',
      source: 'live',
      observedAt: now.toISOString(),
    };
    const v = buildProductView({ product, listings: [listing], observations: [obs], mode: 'demo' });
    expect(v.offers).toEqual([]);
    expect(v.history.points).toEqual([]);
  });

  it('reports the saving versus the retailer being viewed', () => {
    const v = getDemoProductView('sony-wh-1000xm5-black', now, true)!;
    if (v.viewing && v.cheapest && v.viewing.id !== v.cheapest.id) {
      expect(v.saving!.amount).toBe(v.viewing.comparableAmount - v.cheapest.comparableAmount);
    } else {
      expect(v.saving).toBeNull();
    }
  });
});
