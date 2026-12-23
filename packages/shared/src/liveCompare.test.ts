import { describe, expect, it } from 'vitest';
import { STALE_AFTER_MS, type LiveProductView, type PageProduct, type TrackedListing, type TrackedProduct } from './live';
import { buildLiveView, confirmMatch, updateTarget } from './liveCompare';
import type { Availability, PriceObservation, PriceSource, RetailerId } from './types';

const NOW = new Date('2026-12-22T12:00:00.000Z');
const SCAN_GTIN = '887276638348';
const OVERCLOCKERS_GTIN = '8806094215038';
const MPN = 'MZ-V9P2T0BW';

const gbp = (pounds: number) => ({ amount: Math.round(pounds * 100), currency: 'GBP' as const });
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

const page = (over: Partial<PageProduct> = {}): PageProduct => ({
  title: 'Samsung 990 PRO 2TB SSD',
  brand: 'Samsung',
  identifiers: { mpn: MPN },
  price: gbp(100),
  deliveryCost: gbp(0),
  availability: 'in_stock',
  confidence: 'high',
  ...over,
});
const ids = (identifiers: PageProduct['identifiers'], brand: string | null = 'Samsung') => page({ identifiers, brand });

function listing(
  id: string,
  over: (Partial<PageProduct> & { checkedAt?: string; source?: PriceSource }) | null = {},
  rest: Partial<TrackedListing> = {},
): TrackedListing {
  const retailer: RetailerId = rest.retailer ?? 'scan';
  return {
    id,
    retailer,
    url: `https://www.${retailer}.co.uk/products/${id}`,
    addedAt: ago(0),
    latest: over && ({ ...page(), source: 'scraped', checkedAt: ago(0), ...over } as TrackedListing['latest']),
    problem: null,
    ...rest,
  };
}
const tracked = (...listings: TrackedListing[]): TrackedProduct => ({ id: 'p1', addedAt: '2026-12-20T00:00:00.000Z', target: null, listings });

let nextObs = 0;
const obs = (
  listingId: string,
  observedAt: string,
  pounds: number,
  source: PriceSource = 'scraped',
  availability: Availability = 'in_stock',
): PriceObservation => ({ id: `o${nextObs++}`, listingId, observedAt, price: gbp(pounds), source, availability });

const view = (product: TrackedProduct, observations: PriceObservation[] = [], checking: string[] = []) =>
  buildLiveView(product, observations, { now: NOW, checking: new Set(checking) });
const matchesOf = (...listings: TrackedListing[]) => view(tracked(...listings)).listings.map((l) => l.match);
const rankedIds = (...listings: TrackedListing[]) => view(tracked(...listings)).ranked.map((o) => o.id);

describe('confirmMatch', () => {
  it('matches the Scan and Overclockers pages by part number, though their barcodes differ', () => {
    expect(confirmMatch(ids({ gtin: SCAN_GTIN, mpn: MPN }), ids({ gtin: OVERCLOCKERS_GTIN, mpn: MPN }))).toBe('mpn');
  });

  it('matches equal barcodes whatever the brand and part number say', () => {
    const a = ids({ gtin: OVERCLOCKERS_GTIN, mpn: 'AAA-111' }, null);
    expect(confirmMatch(a, ids({ gtin: OVERCLOCKERS_GTIN, mpn: 'BBB-222' }, 'Other'))).toBe('gtin');
  });

  it('prefers the barcode when both match', () => {
    expect(confirmMatch(ids({ gtin: SCAN_GTIN, mpn: MPN }), ids({ gtin: SCAN_GTIN, mpn: MPN }))).toBe('gtin');
  });

  it('treats 12, 13 and 14 digit forms of one barcode as equal', () => {
    const forms = [SCAN_GTIN, `0${SCAN_GTIN}`, `00${SCAN_GTIN}`].map((gtin) => ids({ gtin }));
    for (const a of forms) for (const b of forms) expect(confirmMatch(a, b)).toBe('gtin');
  });

  it('does not treat a multipack barcode as the single item', () => {
    // Valid 14-digit code with packaging digit 1 around the same 12 digits.
    expect(confirmMatch(ids({ gtin: '18806094215035' }), ids({ gtin: OVERCLOCKERS_GTIN }))).toBeNull();
  });

  it.each([
    ['a wrong check digit', '887276638349'],
    ['all zeros, 13 digits', '0000000000000'],
    ['all zeros, 8 digits', '00000000'],
    ['the wrong length', '8872766383'],
    ['blank', ''],
  ])('ignores a barcode that is %s', (_, gtin) => {
    expect(confirmMatch(ids({ gtin }), ids({ gtin }))).toBeNull();
  });

  it.each([
    'mz-v9p2t0bw',
    'MZV9P2T0BW',
    ' MZ V9P2T0BW\u00a0',
    'MZ\u2010V9P2T0BW',
    'MZ\u2011V9P2T0BW',
    'MZ\u2013V9P2T0BW',
    'MZ\u2014V9P2T0BW',
    'MZ\u2212V9P2T0BW',
  ])('ignores case, spaces and dashes in part number %j', (mpn) => {
    expect(confirmMatch(ids({ mpn: MPN }), ids({ mpn }))).toBe('mpn');
    expect(confirmMatch(ids({ mpn }), ids({ mpn: MPN }))).toBe('mpn');
  });

  it('ignores case, spaces and dashes in the brand', () => {
    expect(confirmMatch(ids({ mpn: MPN }, 'Western Digital'), ids({ mpn: MPN }, 'WESTERN-DIGITAL '))).toBe('mpn');
  });

  it.each(['MZ-V9P1T0BW', 'MZ-V9P2T0BW/EU', 'MZ.V9P2T0BW', 'MZ-V9P2T0B', 'MZ-V9P2T0CW'])(
    'does not match the similar part number %s',
    (mpn) => {
      expect(confirmMatch(ids({ mpn: MPN }), ids({ mpn }))).toBeNull();
    },
  );

  it.each(['N/A', 'TBC', 'Unknown', '0000', '0-0-0-0', '', '   ', '----', 'A-1', '990'])(
    'never matches on the filler or too-short part number %j',
    (mpn) => {
      expect(confirmMatch(ids({ mpn }), ids({ mpn }))).toBeNull();
    },
  );

  it('accepts a part number of exactly four characters', () => {
    expect(confirmMatch(ids({ mpn: 'AB-12' }), ids({ mpn: 'ab12' }))).toBe('mpn');
  });

  it.each([null, '', '  ', '-'])('needs a brand: %j', (brand) => {
    expect(confirmMatch(ids({ mpn: MPN }, brand), ids({ mpn: MPN }, brand))).toBeNull();
    expect(confirmMatch(ids({ mpn: MPN }), ids({ mpn: MPN }, brand))).toBeNull();
  });

  it('does not match the same part number from another brand', () => {
    expect(confirmMatch(ids({ mpn: MPN }), ids({ mpn: MPN }, 'Crucial'))).toBeNull();
  });

  it('never matches on title or shop stock code', () => {
    expect(confirmMatch(ids({ retailerSku: 'LN130047' }), ids({ retailerSku: 'LN130047' }))).toBeNull();
  });
});

describe('buildLiveView: which listings are the same product', () => {
  const A = { identifiers: { gtin: OVERCLOCKERS_GTIN, mpn: 'AAA-111' } };
  const bridge = { identifiers: { gtin: OVERCLOCKERS_GTIN, mpn: 'BBB-222' } };
  const viaBridge = { identifiers: { gtin: SCAN_GTIN, mpn: 'BBB-222' } };
  const other = { identifiers: { mpn: 'ZZZ-999' } };

  it('labels the reference, matches, mismatches and unread pages', () => {
    expect(matchesOf(listing('a', A), listing('b', bridge), listing('c', other), listing('d', null))).toEqual([
      'reference',
      'gtin',
      'unconfirmed',
      'unknown',
    ]);
  });

  it('confirms through another confirmed listing, in either order', () => {
    expect(matchesOf(listing('a', A), listing('b', bridge), listing('c', viaBridge))).toEqual(['reference', 'gtin', 'mpn']);
    expect(matchesOf(listing('a', A), listing('c', viaBridge), listing('b', bridge))).toEqual(['reference', 'mpn', 'gtin']);
  });

  it('follows a long chain listed backwards', () => {
    const last = { identifiers: { gtin: SCAN_GTIN, mpn: 'CCC-333' } };
    expect(matchesOf(listing('a', A), listing('d', last), listing('c', viaBridge), listing('b', bridge))).toEqual([
      'reference',
      'gtin',
      'mpn',
      'gtin',
    ]);
  });

  it('says how each listing is linked to the reference, not just to a neighbour', () => {
    const b = { identifiers: { gtin: SCAN_GTIN, mpn: 'AAA-111' } };
    expect(matchesOf(listing('a', { identifiers: { mpn: 'AAA-111' } }), listing('b', b), listing('c', b))).toEqual([
      'reference',
      'mpn',
      'gtin',
    ]);
  });

  it('does not confirm listings that only match an unconfirmed one', () => {
    const result = view(tracked(listing('a', A), listing('b', other), listing('c', other)));
    expect(result.listings.map((l) => l.match)).toEqual(['reference', 'unconfirmed', 'unconfirmed']);
    expect(result.ranked.map((o) => o.id)).toEqual(['a']);
  });

  it('compares the other shops when the first one added is blocked and unread', () => {
    const problem = { kind: 'blocked', until: '2026-12-23T12:00:00.000Z' } as const;
    const result = view(
      tracked(
        listing('a', null, { retailer: 'currys', problem }),
        listing('b', { ...A, title: 'From Scan', price: gbp(396) }),
        listing('c', { ...A, price: gbp(400) }, { retailer: 'overclockers' }),
      ),
      [obs('b', '2026-12-22T09:00:00Z', 396)],
    );
    expect(result.listings.map((l) => l.match)).toEqual(['unknown', 'reference', 'gtin']);
    expect(result.name).toBe('From Scan');
    // The screens find a ranked price's listing by this id.
    expect(result.ranked.map((o) => o.id)).toEqual(['b', 'c']);
    expect(result.history).toEqual([{ date: '2026-12-22', price: 39600 }]);
  });

  it('works the matches out again when an earlier listing is read later', () => {
    const later = [listing('b', A), listing('c', A)];
    const matching = view(tracked(listing('a', { ...A, title: 'First' }), ...later));
    expect(matching.listings.map((l) => l.match)).toEqual(['reference', 'gtin', 'gtin']);
    expect(matching.name).toBe('First');
    const different = view(tracked(listing('a', { ...other, title: 'First' }), ...later), [obs('b', ago(0), 1)]);
    expect(different.listings.map((l) => l.match)).toEqual(['reference', 'unconfirmed', 'unconfirmed']);
    expect(different.ranked.map((o) => o.id)).toEqual(['a']);
    expect(different.history).toEqual([]);
  });

  it('has no reference until something has been read', () => {
    const result = view(tracked(listing('a', null), listing('b', null)));
    expect(result.listings.map((l) => l.match)).toEqual(['unknown', 'unknown']);
    expect(result).toMatchObject({ name: null, brand: null, ranked: [], beforeDelivery: false, history: [] });
  });

  it('takes the name and brand from the reference', () => {
    const result = view(tracked(listing('a', { title: 'First', brand: null }), listing('b', { title: 'Second' })));
    expect(result).toMatchObject({ id: 'p1', name: 'First', brand: null, addedAt: '2026-12-20T00:00:00.000Z' });
  });
});

describe('buildLiveView: ranking', () => {
  it('ranks confirmed prices with who, where and when', () => {
    const result = view(
      tracked(
        listing('oc', { price: gbp(399.95) }, { retailer: 'overclockers' }),
        listing('scan', { price: gbp(395.99), checkedAt: ago(5000) }),
      ),
    );
    expect(result.ranked.map((o) => [o.id, o.isCheapest])).toEqual([
      ['scan', true],
      ['oc', false],
    ]);
    expect(result.ranked[0]).toMatchObject({
      productId: 'p1',
      retailer: 'scan',
      retailerName: 'Scan',
      source: 'scraped',
      lastVerifiedAt: ago(5000),
      total: gbp(395.99),
    });
  });

  it('leaves out a cheaper unconfirmed listing', () => {
    const cheap = listing('b', { identifiers: { mpn: 'MZ-V9P1T0BW' }, price: gbp(1) });
    expect(rankedIds(listing('a'), cheap)).toEqual(['a']);
  });

  it('lets delivery change the winner when every cost is known', () => {
    const result = view(
      tracked(listing('a', { price: gbp(100), deliveryCost: gbp(10) }), listing('b', { price: gbp(105), deliveryCost: gbp(0) })),
    );
    expect(result.beforeDelivery).toBe(false);
    expect(result.ranked.map((o) => [o.id, o.comparableAmount, o.isCheapest])).toEqual([
      ['b', 10500, true],
      ['a', 11000, false],
    ]);
  });

  it('ranks everything on item price when one delivery cost is unknown, and never calls it free', () => {
    const result = view(
      tracked(
        listing('a', { price: gbp(100), deliveryCost: gbp(10) }),
        listing('b', { price: gbp(105), deliveryCost: null }),
        listing('c', { price: gbp(107), deliveryCost: gbp(0) }),
      ),
    );
    expect(result.beforeDelivery).toBe(true);
    expect(result.ranked.map((o) => [o.id, o.comparableAmount, o.deliveryCost, o.total, o.isCheapest])).toEqual([
      ['a', 10000, gbp(10), gbp(110), true],
      ['b', 10500, null, null, false],
      ['c', 10700, gbp(0), gbp(107), false],
    ]);
  });

  it('ignores unknown delivery on listings that are not ranked', () => {
    const result = view(
      tracked(
        listing('a'),
        listing('b', { deliveryCost: null, identifiers: {} }),
        listing('c', { deliveryCost: null, checkedAt: ago(STALE_AFTER_MS + 1) }),
      ),
    );
    expect(result.beforeDelivery).toBe(false);
  });

  it('never makes an out-of-stock listing the cheapest', () => {
    const soldOut = { price: gbp(50), availability: 'out_of_stock' as const };
    const result = view(tracked(listing('a', soldOut), listing('b')));
    expect(result.ranked.map((o) => [o.id, o.isCheapest])).toEqual([
      ['b', true],
      ['a', false],
    ]);
    expect(view(tracked(listing('a', { ...soldOut, deliveryCost: null }))).ranked[0]!.isCheapest).toBe(false);
  });

  it('keeps the last good price in the ranking after a failed check', () => {
    const problem = { kind: 'blocked', until: '2026-12-23T12:00:00.000Z' } as const;
    const result = view(tracked(listing('a', {}, { problem })));
    expect(result.ranked).toHaveLength(1);
    expect(result.listings[0]!.problem).toEqual(problem);
  });

  it('counts the same page added twice once, using the newer reading', () => {
    const url = 'https://www.scan.co.uk/products/same';
    const result = view(
      tracked(listing('old', { deliveryCost: null, checkedAt: ago(1000) }, { url }), listing('new', { price: gbp(120) }, { url })),
    );
    expect(result.ranked.map((o) => o.id)).toEqual(['new']);
    expect(result.beforeDelivery).toBe(false);
  });
});

describe('buildLiveView: stale and checking', () => {
  it('is stale only after more than 24 hours', () => {
    const onTheDot = listing('a', { checkedAt: ago(STALE_AFTER_MS) });
    const justOver = listing('b', { checkedAt: ago(STALE_AFTER_MS + 1) });
    const result = view(tracked(onTheDot, justOver));
    expect(result.listings.map((l) => l.stale)).toEqual([false, true]);
    expect(result.ranked.map((o) => o.id)).toEqual(['a']);
  });

  it('treats an invalid date as stale, and an unread page as not stale', () => {
    const result = view(tracked(listing('a', { checkedAt: 'yesterday' }), listing('b', null)));
    expect(result.listings.map((l) => l.stale)).toEqual([true, false]);
    expect(result.ranked).toEqual([]);
  });

  it('still uses a stale reference to confirm others', () => {
    const result = view(tracked(listing('a', { checkedAt: ago(STALE_AFTER_MS * 3) }), listing('b')));
    expect(result.listings[1]!.match).toBe('mpn');
    expect(result.ranked.map((o) => o.id)).toEqual(['b']);
  });

  it('marks only the listings being checked', () => {
    const result = view(tracked(listing('a'), listing('b', null)), [], ['b', 'elsewhere']);
    expect(result.listings.map((l) => l.checking)).toEqual([false, true]);
  });
});

describe('buildLiveView: history', () => {
  it('keeps the lowest buyable price each day from confirmed listings, stale or not', () => {
    const product = tracked(
      listing('a'),
      listing('b', { checkedAt: ago(STALE_AFTER_MS * 5) }),
      listing('c', { identifiers: {} }),
      listing('d', null),
    );
    const result = view(product, [
      obs('a', '2026-12-10T09:00:00Z', 100),
      obs('b', '2026-12-10T10:00:00Z', 95),
      obs('c', '2026-12-10T11:00:00Z', 5), // not confirmed
      obs('d', '2026-12-10T11:00:00Z', 6), // not read
      obs('gone', '2026-12-10T11:00:00Z', 7), // not this product's
      obs('a', '2026-12-11T09:00:00Z', 101),
      obs('a', '2026-12-11T10:00:00Z', 80, 'scraped', 'out_of_stock'),
      obs('a', '2026-12-11T10:00:00Z', 81, 'scraped', 'preorder'),
      obs('a', '2026-12-11T10:00:00Z', 82, 'scraped', 'unknown'),
      obs('a', '2026-12-12T10:00:00Z', 99, 'scraped', 'limited_stock'),
    ]);
    expect(result.history).toEqual([
      { date: '2026-12-10', price: 9500 },
      { date: '2026-12-11', price: 10100 },
      { date: '2026-12-12', price: 9900 },
    ]);
  });
});

describe('buildLiveView: only scraped data', () => {
  it.each(['demo', 'live', 'user_observed'] as const)('drops %s readings and observations', (source) => {
    const result = view(tracked(listing('a'), listing('b', { source, price: gbp(1) })), [
      obs('a', '2026-12-10T09:00:00Z', 100),
      obs('a', '2026-12-10T10:00:00Z', 1, source),
    ]);
    expect(result.listings[1]).toMatchObject({ latest: null, match: 'unknown', stale: false });
    expect(result.ranked.map((o) => o.id)).toEqual(['a']);
    expect(result.history).toEqual([{ date: '2026-12-10', price: 10000 }]);
  });

  it('treats a demo listing as unread, so it is never the reference', () => {
    const result = view(tracked(listing('a', { source: 'demo', title: 'Sample' }), listing('b', { title: 'Real' })));
    expect(result.name).toBe('Real');
    expect(result.listings.map((l) => l.match)).toEqual(['unknown', 'reference']);
    expect(result.ranked.map((o) => o.id)).toEqual(['b']);
  });
});

describe('buildLiveView: edges', () => {
  it('copes with no listings and no observations', () => {
    expect(view(tracked())).toEqual({
      id: 'p1',
      name: null,
      brand: null,
      addedAt: '2026-12-20T00:00:00.000Z',
      target: null,
      listings: [],
      ranked: [],
      beforeDelivery: false,
      history: [],
    });
  });

  it('changes none of its input', () => {
    const product = tracked(listing('a', { deliveryCost: null }), listing('b', { source: 'demo' }), listing('c'));
    const observations = [obs('a', '2026-12-11T09:00:00Z', 5), obs('a', '2026-12-10T09:00:00Z', 4)];
    const before = structuredClone({ product, observations });
    view(product, observations, ['a']);
    expect({ product, observations }).toEqual(before);
  });
});

describe('prices that must not be ranked', () => {
  const HOUR = 3_600_000;
  it('uses only the newest reading of a page that two addresses lead to', () => {
    const pageUrl = 'https://www.scan.co.uk/products/moved';
    const older = listing('older', { price: gbp(399.95), checkedAt: ago(8 * HOUR) }, { pageUrl });
    const newer = listing('newer', { price: gbp(449.95), checkedAt: ago(0) }, { pageUrl });
    expect(rankedIds(older, newer)).toEqual(['newer']);
    expect(rankedIds(newer, older)).toEqual(['newer']);
  });

  it('leaves out a page a later check cast doubt on, even under its other address', () => {
    const pageUrl = 'https://www.scan.co.uk/products/new';
    const old = listing('old', { checkedAt: ago(5 * 3_600_000) }, { pageUrl });
    const doubted = (at: string) =>
      listing('new', { checkedAt: ago(6 * 3_600_000) }, { pageUrl, problem: { kind: 'unreadable', reason: 'product_mismatch', at } });
    expect(rankedIds(old, doubted(ago(0)))).toEqual([]);
    // Read successfully since, under the other address.
    expect(rankedIds(old, doubted(ago(5.5 * 3_600_000)))).toEqual(['old']);
  });

  it('leaves out a price a later check cast doubt on, but not one it merely could not check', () => {
    const at = ago(0);
    const ranks = (problem: TrackedListing['problem']) => rankedIds(listing('a', {}, { problem })).length === 1;
    expect(ranks({ kind: 'unreadable', reason: 'product_mismatch', at })).toBe(false);
    expect(ranks({ kind: 'failed', reason: 'not_found', at })).toBe(false);
    expect(ranks({ kind: 'failed', reason: 'timeout', at })).toBe(true);
    expect(ranks({ kind: 'blocked', until: at })).toBe(true);
  });

  it('treats a reading from the future as stale, allowing for small clock changes', () => {
    expect(view(tracked(listing('a', { checkedAt: ago(-365 * 24 * HOUR) }))).listings[0]!.stale).toBe(true);
    expect(view(tracked(listing('a', { checkedAt: ago(-60_000) }))).listings[0]!.stale).toBe(false);
  });
});

describe('updateTarget', () => {
  const NOW = new Date('2026-12-23T09:00:00.000Z');
  const EARLIER = '2026-12-22T09:00:00.000Z';
  const waiting = { amount: 10000, setAt: EARLIER, reachedAt: null };
  const reached = { ...waiting, reachedAt: EARLIER };
  const offer = (comparableAmount: number, availability: 'in_stock' | 'out_of_stock' = 'in_stock') =>
    ({ ranked: [{ comparableAmount, availability, isCheapest: availability === 'in_stock' }] }) as unknown as LiveProductView;

  it('is reached at or below the target, once per drop', () => {
    expect(updateTarget(waiting, offer(10001), NOW)).toBe(waiting);
    expect(updateTarget(waiting, offer(10000), NOW)).toEqual({ ...waiting, reachedAt: NOW.toISOString() });
    // Falling further isn't a new drop. Going back above is what allows another.
    expect(updateTarget(reached, offer(9000), NOW)).toBe(reached);
    expect(updateTarget(reached, offer(10001), NOW)).toEqual(waiting);
  });

  it('changes nothing without a price that can be bought', () => {
    for (const view of [{ ranked: [] }, offer(5000, 'out_of_stock')]) {
      expect(updateTarget(waiting, view, NOW)).toBe(waiting);
      expect(updateTarget(reached, view, NOW)).toBe(reached);
    }
    expect(updateTarget(null, offer(1), NOW)).toBeNull();
  });
});
