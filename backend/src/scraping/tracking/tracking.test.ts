import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ListingResult, PriceSource, ProductDataProvider } from '@pricepilot/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JsonFile } from '../../storage/jsonFile';
import type { PageFetcher } from '../contract';
import type { ScrapedOffer } from '../provider';
import { createTrackingService } from './index';

// Stand-in shops: every reading here is made up.
const SCAN = 'https://www.scan.co.uk/products/drive';
const OCUK = 'https://www.overclockers.co.uk/drive-1';
const GTIN = '8806094215038';
const OTHER_GTIN = '887276638348';
const HOUR = 3_600_000;

let dir: string;
let clock: number;
let asked: string[];
let answers: Map<string, () => ListingResult | Promise<ListingResult>>;
let failWrites: boolean;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pricepilot-tracking-'));
  clock = Date.parse('2026-12-22T09:00:00.000Z');
  asked = [];
  answers = new Map();
  failWrites = false;
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const iso = () => new Date(clock).toISOString();
const path = () => join(dir, 'tracked.json');
const saved = async () => JSON.parse(await readFile(path(), 'utf8'));

class TestFile extends JsonFile {
  override write(value: unknown) {
    return failWrites ? Promise.reject(new Error('disk full')) : super.write(value);
  }
}

const ok = (url: string, pounds: number, over: Partial<ScrapedOffer> = {}): ListingResult => ({
  status: 'ok',
  fromCache: false,
  offer: {
    providerId: 'fake',
    retailer: 'scan',
    title: 'Drive 2TB',
    brand: 'Acme',
    modelNumber: null,
    identifiers: { gtin: GTIN },
    url,
    price: { amount: pounds * 100, currency: 'GBP' },
    deliveryCost: null,
    availability: 'in_stock',
    source: 'scraped',
    verifiedAt: iso(),
    confidence: 'high',
    ...over,
  } as ScrapedOffer,
});

function start(isProductUrl: (url: URL) => boolean = () => true) {
  const provider: ProductDataProvider = {
    id: 'fake',
    source: 'scraped',
    retailers: ['scan', 'overclockers'],
    isConfigured: () => true,
    findOffers: async () => [],
    fetchListing: async (url) => {
      asked.push(url);
      return (answers.get(url) ?? (() => ok(url, 100)))();
    },
  };
  const fetcher: PageFetcher = {
    fetchPage: async () => { throw new Error('only the provider fetches pages'); },
    blockedUntil: async (r) => (r === 'argos' ? '2026-12-23T09:00:00.000Z' : null),
  };
  let n = 0;
  const prefix = Math.random().toString(36).slice(2);
  return createTrackingService({
    provider, fetcher, isProductUrl,
    file: new TestFile(path()),
    now: () => new Date(clock),
    newId: () => `${prefix}-${++n}`,
  });
}
/** A check that waits until released. */
function hold(url: string, result: () => ListingResult) {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  answers.set(url, () => gate.then(result));
  return release;
}
async function withProduct() {
  const service = start();
  const { id } = await service.add(SCAN);
  await service.whenIdle();
  const refresh = async () => {
    await service.refresh(id);
    await service.whenIdle();
    return service.get(id);
  };
  return { service, id, refresh };
}

describe('adding', () => {
  it('returns at once while the page is checked, then has its price', async () => {
    const release = hold(SCAN, () => ok(SCAN, 395));
    const service = start();
    const added = await service.add(`  ${SCAN}?utm=me#reviews `);
    expect(added.listings[0]).toMatchObject({ url: SCAN, retailer: 'scan', checking: true, latest: null });
    expect(JSON.stringify(await saved())).not.toContain('utm');
    release();
    await service.whenIdle();
    const [product] = await service.list();
    expect(product).toMatchObject({ name: 'Drive 2TB', history: [{ date: '2026-12-22', price: 39_500 }] });
    expect(product!.listings[0]).toMatchObject({ checking: false, latest: { source: 'scraped', checkedAt: iso(), confidence: 'high' } });
    expect(product!.listings[0]).not.toHaveProperty('knownAs');
    expect(product!.ranked[0]).toMatchObject({ source: 'scraped', deliveryCost: null, total: null });
  });

  it.each([
    'https://www.amazon.co.uk/dp/B0', 'http://www.scan.co.uk/products/x', 'https://scan.co.uk.evil.com/x',
    'https://me:pw@www.scan.co.uk/x', 'https://www.scan.co.uk:8443/x', 'javascript:alert(1)', '',
  ])('refuses %j', async (url) => {
    await expect(start().add(url)).rejects.toMatchObject({ name: 'LiveError', code: 'unsupported_url' });
    expect(asked).toEqual([]);
  });

  it('refuses pages that are not products', async () => {
    const service = start((u) => u.pathname.startsWith('/products/'));
    await expect(service.add('https://www.scan.co.uk/search?q=ssd')).rejects.toMatchObject({ code: 'unsupported_url' });
  });

  it('refuses the same page twice, anywhere in the list and even after a redirect', async () => {
    const moved = 'https://www.scan.co.uk/products/moved';
    answers.set(SCAN, () => ok(moved, 100));
    const { service, id } = await withProduct();
    const { id: second } = await service.add(OCUK);
    for (const url of [`${SCAN}?a=1`, `${SCAN}/#x`, moved]) {
      await expect(service.add(url)).rejects.toMatchObject({ code: 'already_added' });
      await expect(service.addListing(id, url)).rejects.toMatchObject({ code: 'already_added' });
      await expect(service.addListing(second, url)).rejects.toMatchObject({ code: 'already_added' });
    }
    // Two requests at the same moment can't both get in.
    const both = await Promise.allSettled([1, 2].map(() => service.add('https://www.scan.co.uk/products/new')));
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    await service.whenIdle();
  });

  it('enforces both limits', async () => {
    const service = start();
    const { id } = await service.add(SCAN);
    for (let i = 1; i < 8; i++) await service.addListing(id, `${SCAN}-${i}`);
    await expect(service.addListing(id, `${SCAN}-8`)).rejects.toMatchObject({ code: 'limit_reached' });
    for (let i = 1; i < 50; i++) await service.add(`${OCUK}${i}`);
    await expect(service.add(`${OCUK}-more`)).rejects.toMatchObject({ code: 'limit_reached' });
    await service.whenIdle();
  });
});

describe('checking', () => {
  it('queues a page once, one at a time per shop, with shops in parallel', async () => {
    const service = start();
    const release = hold(SCAN, () => ok(SCAN, 100));
    const releaseOther = hold(OCUK, () => ok(OCUK, 100));
    const { id } = await service.add(SCAN);
    await service.addListing(id, `${SCAN}-b`);
    await service.addListing(id, OCUK);
    await service.refresh(id);
    await service.refreshAll();
    await new Promise((r) => setTimeout(r, 20));
    expect(asked).toEqual([SCAN, OCUK]);
    releaseOther();
    release();
    await service.whenIdle();
    expect(asked).toEqual([SCAN, OCUK, `${SCAN}-b`]);
  });

  it('checks nothing by itself when restarted', async () => {
    const { id } = await withProduct();
    asked = [];
    const restarted = start();
    expect((await restarted.get(id)).listings[0]!.latest!.price.amount).toBe(10_000);
    await restarted.whenIdle();
    expect(asked).toEqual([]);
  });

  it('keeps the last good reading when a check fails, and clears the problem when one works', async () => {
    const { refresh } = await withProduct();
    const first = iso();
    const until = '2026-12-23T09:00:00.000Z';
    const at = '2026-12-22T10:00:00.000Z';
    const cases: [ListingResult, object][] = [
      [{ status: 'blocked', until }, { kind: 'blocked', until }],
      [{ status: 'unreadable', reason: 'ambiguous_price', checkedAt: at }, { kind: 'unreadable', reason: 'ambiguous_price', at }],
      [{ status: 'failed', reason: 'timeout', checkedAt: at }, { kind: 'failed', reason: 'timeout', at }],
    ];
    for (const [result, problem] of cases) {
      answers.set(SCAN, () => result);
      const v = await refresh();
      expect(v.listings[0]).toMatchObject({ problem, latest: { price: { amount: 10_000 }, checkedAt: first } });
      expect(v.history).toHaveLength(1);
    }
    answers.set(SCAN, () => { throw new Error('crash'); });
    expect((await refresh()).listings[0]!.problem).toMatchObject({ kind: 'failed', reason: 'network_error' });
    answers.delete(SCAN);
    expect((await refresh()).listings[0]!.problem).toBeNull();
  });

  it('puts a block on the page that was asked for, not its neighbour', async () => {
    const { service, id } = await withProduct();
    answers.set(`${SCAN}-b`, () => ({ status: 'blocked', until: iso() }));
    await service.addListing(id, `${SCAN}-b`);
    await service.whenIdle();
    expect((await service.get(id)).listings.map((l) => l.problem?.kind)).toEqual([undefined, 'blocked']);
  });

  it('records one observation per real fetch', async () => {
    const { refresh } = await withProduct();
    const fetched = iso();
    clock += HOUR;
    answers.set(SCAN, () => ({ ...ok(SCAN, 100, { verifiedAt: fetched }), fromCache: true }) as ListingResult);
    await refresh();
    expect((await saved()).observations).toHaveLength(1);
    clock += 6 * HOUR;
    answers.set(SCAN, () => ok(SCAN, 90));
    await refresh();
    expect((await saved()).observations.map((o: { price: { amount: number } }) => o.price.amount)).toEqual([10_000, 9_000]);
  });

  it.each<[string, Partial<ScrapedOffer>]>([
    ['demo', { source: 'demo' as PriceSource }],
    ['live', { source: 'live' as PriceSource }],
    ['zero-priced', { price: { amount: 0, currency: 'GBP' } }],
    ["another shop's", { url: OCUK }],
  ])('never stores a %s reading', async (_, over) => {
    const { refresh } = await withProduct();
    answers.set(SCAN, () => ok(SCAN, 50, over));
    const v = await refresh();
    expect(v.listings[0]).toMatchObject({ latest: { price: { amount: 10_000 } }, problem: { kind: 'unreadable' } });
    expect((await saved()).observations).toHaveLength(1);
  });

  it('only accepts a provider that reads shop pages', () => {
    const demo = { id: 'mock', source: 'demo', fetchListing: async () => ok(SCAN, 1) } as unknown as ProductDataProvider;
    expect(() => createTrackingService({ provider: demo, fetcher: {} as PageFetcher, file: new JsonFile(path()) })).toThrow();
  });
});

describe('matching', () => {
  it("keeps the owner's address and the match after a redirect", async () => {
    const { service, id } = await withProduct();
    answers.set(OCUK, () => ok('https://www.overclockers.co.uk/moved', 90));
    await service.addListing(id, OCUK);
    await service.whenIdle();
    const v = await service.get(id);
    expect(v.listings[1]).toMatchObject({ url: OCUK, match: 'gtin' });
    expect(v.ranked.map((o) => o.price.amount)).toEqual([9_000, 10_000]);
  });

  it('drops the match and old prices when a page becomes a different product', async () => {
    const { service, id, refresh } = await withProduct();
    answers.set(OCUK, () => ok(OCUK, 90));
    await service.addListing(id, OCUK);
    await service.whenIdle();
    expect((await service.get(id)).history[0]!.price).toBe(9_000);
    clock += 7 * HOUR;
    answers.set(OCUK, () => ok(OCUK, 20, { identifiers: { gtin: OTHER_GTIN } }));
    const v = await refresh();
    expect(v.listings[1]!.match).toBe('unconfirmed');
    expect(v.ranked.map((o) => o.price.amount)).toEqual([10_000]);
    expect(v.history.map((h) => h.price)).toEqual([10_000]);
    const listingId = v.listings[1]!.id;
    const kept = (await saved()).observations.filter((o: { listingId: string }) => o.listingId === listingId);
    expect(kept.map((o: { price: { amount: number } }) => o.price.amount)).toEqual([2_000]);
  });

  const HISTORIES: [string, Partial<ScrapedOffer>[], number][] = [
    ['a changed part number', [{ identifiers: { mpn: 'AB-1234' } }, { identifiers: { mpn: 'AB-9999' } }], 1],
    ['the same part number written differently', [{ identifiers: { mpn: 'AB-1234' } }, { identifiers: { mpn: 'ab 1234' } }], 2],
    ['a barcode that disappears for one reading', [{ identifiers: { gtin: GTIN, retailerSku: '1' } }, { identifiers: { retailerSku: '1' } }, { identifiers: { gtin: OTHER_GTIN, retailerSku: '1' } }], 1],
    ['a changed shop code and nothing else', [{ identifiers: { retailerSku: '1' } }, { identifiers: { retailerSku: '2' } }], 1],
    ['no identifiers and a new title', [{ identifiers: {} }, { identifiers: {}, title: 'Drive 4TB' }], 1],
    ['no identifiers and the same title', [{ identifiers: {} }, { identifiers: {} }], 2],
  ];
  it.each(HISTORIES)('handles %s', async (_, readings, expected) => {
    const service = start();
    let id = '';
    for (const r of readings) {
      answers.set(SCAN, () => ok(SCAN, 100, r));
      if (id) await service.refresh(id);
      else ({ id } = await service.add(SCAN));
      await service.whenIdle();
      clock += 7 * HOUR;
    }
    expect((await saved()).observations).toHaveLength(expected);
  });
});

describe('removing', () => {
  it('drops a result that arrives after its listing or product has gone', async () => {
    const { service, id } = await withProduct();
    const release = hold(OCUK, () => ok(OCUK, 5));
    const { listings } = await service.addListing(id, OCUK);
    expect((await service.removeListing(id, listings[1]!.id))!.listings).toHaveLength(1);
    release();
    await service.whenIdle();
    expect((await service.get(id)).listings).toHaveLength(1);

    const again = hold(SCAN, () => ok(SCAN, 5));
    await service.refresh(id);
    await service.remove(id);
    again();
    await service.whenIdle();
    expect(await saved()).toMatchObject({ products: [], observations: [] });
  });

  it("doesn't ask a shop for a page removed while it was waiting", async () => {
    const service = start();
    const release = hold(SCAN, () => ok(SCAN, 1));
    await service.add(SCAN);
    const { id } = await service.add(`${SCAN}-b`);
    await service.remove(id);
    release();
    await service.whenIdle();
    expect(asked).toEqual([SCAN]);
  });

  it('removes the product with its last listing, and its history', async () => {
    const { service, id } = await withProduct();
    const { listings } = await service.get(id);
    await expect(service.removeListing(id, 'nope')).rejects.toMatchObject({ code: 'not_found' });
    expect(await service.removeListing(id, listings[0]!.id)).toBeNull();
    expect(await saved()).toMatchObject({ products: [], observations: [] });
    for (const call of [service.get(id), service.refresh(id), service.remove(id), service.addListing(id, OCUK)]) {
      await expect(call).rejects.toMatchObject({ code: 'not_found' });
    }
  });
});

describe('the file', () => {
  it('says so when adding or removing could not be saved, and changes nothing', async () => {
    const { service, id } = await withProduct();
    asked = [];
    failWrites = true;
    await expect(service.add(OCUK)).rejects.toMatchObject({ code: 'server_error' });
    await expect(service.remove(id)).rejects.toMatchObject({ code: 'server_error' });
    failWrites = false;
    expect(await service.list()).toHaveLength(1);
    expect(asked).toEqual([]);
  });

  it('says so when a price could not be saved, and saves it once it can', async () => {
    const { service, id } = await withProduct();
    clock += 7 * HOUR;
    answers.set(SCAN, () => ok(SCAN, 80));
    await service.refresh(id);
    failWrites = true;
    await service.whenIdle();
    await expect(service.get(id)).rejects.toMatchObject({ code: 'server_error' });
    await expect(service.list()).rejects.toMatchObject({ code: 'server_error' });
    expect((await saved()).observations).toHaveLength(1);
    failWrites = false;
    expect((await service.get(id)).listings[0]!.latest!.price.amount).toBe(8_000);
    expect((await saved()).observations).toHaveLength(2);
  });

  it('refuses a damaged or mixed file and leaves it alone', async () => {
    await withProduct();
    const good = await saved();
    const edit = (change: (s: any) => void) => {
      const s = structuredClone(good);
      change(s);
      return JSON.stringify(s);
    };
    const bad = [
      '{"half":',
      '[]',
      edit((s) => (s.version = 2)),
      edit((s) => (s.dailyChecks = 'yes')),
      edit((s) => (s.dailyChecks = null)),
      edit((s) => (s.products[0].target = 9999)),
      edit((s) => (s.products[0].target = { amount: 0, setAt: iso(), reachedAt: null })),
      edit((s) => (s.products[0].target = { amount: 9999, setAt: iso() })),
      edit((s) => (s.products[0].listings[0].latest.source = 'demo')),
      edit((s) => (s.products[0].listings[0].latest.price.amount = 0)),
      edit((s) => (s.products[0].listings[0].latest.deliveryCost = {})),
      edit((s) => (s.products[0].listings[0].url = 'https://www.amazon.co.uk/dp/B0')),
      edit((s) => (s.products[0].listings[0].retailer = 'currys')),
      edit((s) => (s.products[0].listings = [])),
      edit((s) => s.products.push(s.products[0])),
      edit((s) => (s.observations[0].source = 'demo')),
      edit((s) => (s.observations[0].listingId = 'gone')),
    ];
    for (const text of bad) {
      await writeFile(path(), text);
      const service = start();
      await expect(service.list(), text).rejects.toMatchObject({ code: 'server_error', message: expect.stringContaining('damaged') });
      await expect(service.add(OCUK)).rejects.toMatchObject({ code: 'server_error' });
      expect(await readFile(path(), 'utf8')).toBe(text);
    }
    await writeFile(path(), JSON.stringify(good));
    expect(await start().list()).toHaveLength(1);
  });
});

describe('target prices', () => {
  /** Scan is read first and Overclockers after, each at the price given. */
  async function twoShops(scan: number, ocuk: number) {
    const set = (url: string, pounds: number) => answers.set(url, () => ok(url, pounds, { retailer: url === SCAN ? 'scan' : 'overclockers' }));
    set(SCAN, scan);
    set(OCUK, ocuk);
    const { service, id, refresh } = await withProduct();
    await service.addListing(id, OCUK);
    await service.whenIdle();
    return { service, id, refresh, set };
  }

  it('is reached once per drop, and again only after going back above', async () => {
    const { service, id, refresh } = await withProduct();
    expect((await service.setTarget(id, 9000)).target).toEqual({ amount: 9000, setAt: iso(), reachedAt: null });
    const priced = (pounds: number) => {
      clock += 7 * HOUR;
      answers.set(SCAN, () => ok(SCAN, pounds));
      return refresh();
    };
    const first = (await priced(90)).target!.reachedAt;
    expect(first).toBe(iso());
    expect((await priced(80)).target!.reachedAt).toBe(first);
    expect((await priced(91)).target!.reachedAt).toBeNull();
    expect((await priced(90)).target!.reachedAt).toBe(iso());
    // Kept in the file, so a restart doesn't announce it again.
    expect((await start().get(id)).target).toEqual((await service.get(id)).target);
  });

  it('counts a price that is already low enough, and leaves the same target as it was', async () => {
    const { service, id } = await withProduct();
    const { target } = await service.setTarget(id, 10_000);
    expect(target).toEqual({ amount: 10_000, setAt: iso(), reachedAt: iso() });
    clock += HOUR;
    failWrites = true;
    expect((await service.setTarget(id, 10_000)).target).toEqual(target);
    failWrites = false;
    expect((await service.setTarget(id, 9999)).target).toEqual({ amount: 9999, setAt: iso(), reachedAt: null });
    expect((await service.setTarget(id, null)).target).toBeNull();
    expect((await saved()).products[0].target).toBeNull();
  });

  it('refuses amounts that make no sense, and changes nothing', async () => {
    const { service, id } = await withProduct();
    for (const amount of [0, -1, 99.5, NaN, 5_000_001]) {
      await expect(service.setTarget(id, amount)).rejects.toMatchObject({ code: 'invalid_request' });
    }
    await expect(service.setTarget('gone', 100)).rejects.toMatchObject({ code: 'not_found' });
    expect((await service.get(id)).target).toBeNull();
    failWrites = true;
    await expect(service.setTarget(id, 100)).rejects.toMatchObject({ code: 'server_error' });
    expect((await service.get(id)).target).toBeNull();
  });

  it('stays as it was when a check gives no price', async () => {
    const { service, id, refresh } = await withProduct();
    await service.setTarget(id, 10_000);
    const before = (await service.get(id)).target;
    clock += 25 * HOUR;
    answers.set(SCAN, () => ({ status: 'failed', reason: 'network_error', checkedAt: iso() }));
    expect(await refresh()).toMatchObject({ ranked: [], target: before });
  });

  it("isn't announced again because a dearer shop was read first the next day", async () => {
    const { service, id, refresh, set } = await twoShops(110, 90);
    const { target } = await service.setTarget(id, 9500);
    expect(target!.reachedAt).toBe(iso());
    clock += 25 * HOUR;
    const release = hold(OCUK, () => ok(OCUK, 90, { retailer: 'overclockers' }));
    await service.refresh(id);
    await vi.waitFor(async () => expect((await service.get(id)).ranked.map((o) => o.retailer)).toEqual(['scan']));
    expect((await service.get(id)).target).toEqual(target);
    release();
    await service.whenIdle();
    expect((await service.get(id)).target).toEqual(target);
    // Once the cheaper shop has really gone up, it is over.
    clock += 25 * HOUR;
    set(OCUK, 100);
    expect((await refresh()).target!.reachedAt).toBeNull();
  });

  it('stops waiting for a low price nobody has confirmed for days', async () => {
    const { service, id, refresh } = await twoShops(110, 90);
    await service.setTarget(id, 9500);
    answers.set(OCUK, () => ({ status: 'failed', reason: 'network_error', checkedAt: iso() }));
    clock += 48 * HOUR;
    expect((await refresh()).target!.reachedAt).not.toBeNull();
    clock += 25 * HOUR;
    expect((await refresh()).target!.reachedAt).toBeNull();
  });

  it('is looked at again when the shop that reached it is removed', async () => {
    const { service, id } = await twoShops(110, 90);
    const { listings } = await service.setTarget(id, 9500);
    const left = await service.removeListing(id, listings[1]!.id);
    expect(left!.target!.reachedAt).toBeNull();
    expect((await saved()).products[0].target.reachedAt).toBeNull();
  });
});

describe('daily checks', () => {
  /** How many pages were asked for because they were due. */
  async function due(service: ReturnType<typeof start>) {
    const before = asked.length;
    await service.checkDue();
    await service.whenIdle();
    return asked.length - before;
  }
  const at = (time: string) => void (clock = Date.parse(time));

  it('checks each page once per UK day', async () => {
    const { service } = await withProduct();
    expect(await due(service)).toBe(0);
    at('2026-12-22T23:59:00.000Z');
    expect(await due(service)).toBe(0);
    at('2026-12-23T00:01:00.000Z');
    expect(await due(service)).toBe(1);
    at('2026-12-23T23:00:00.000Z');
    expect([await due(service), await due(start())]).toEqual([0, 0]);
  });

  it('waits at least 6 hours, even past midnight', async () => {
    at('2026-12-22T22:00:00.000Z');
    const { service } = await withProduct();
    at('2026-12-23T03:59:59.000Z');
    expect(await due(service)).toBe(0);
    at('2026-12-23T04:00:00.000Z');
    expect(await due(service)).toBe(1);
  });

  it('goes by the day in the UK, in summer and winter', async () => {
    // The clocks went forward on 28 March 2027, so midnight that night was at 23:00 UTC.
    at('2027-03-28T12:00:00.000Z');
    const { service } = await withProduct();
    at('2027-03-28T22:59:00.000Z');
    expect(await due(service)).toBe(0);
    at('2027-03-28T23:00:00.000Z');
    expect(await due(service)).toBe(1);
    // They go back on 31 October, so midnight is at 00:00 UTC again.
    at('2027-10-31T12:00:00.000Z');
    expect(await due(service)).toBe(1);
    at('2027-10-31T23:30:00.000Z');
    expect(await due(service)).toBe(0);
    at('2027-11-01T00:00:00.000Z');
    expect(await due(service)).toBe(1);
  });

  it('counts a failed check, and finishes one that was cut short', async () => {
    const { service } = await withProduct();
    at('2026-12-23T09:00:00.000Z');
    answers.set(SCAN, () => ({ status: 'failed', reason: 'timeout', checkedAt: iso() }));
    expect(await due(service)).toBe(1);
    at('2026-12-23T20:00:00.000Z');
    expect([await due(service), await due(start())]).toEqual([0, 0]);

    hold(OCUK, () => ok(OCUK, 100)); // Closed before the answer came.
    await service.add(OCUK);
    const restarted = start();
    answers.delete(OCUK);
    expect(await due(restarted)).toBe(1);
    expect((await restarted.list())[1]!.ranked).toHaveLength(1);
  });

  it('never asks a shop that refused, until the owner refreshes', async () => {
    const other = 'https://www.scan.co.uk/products/other';
    const { service, refresh } = await withProduct();
    await service.add(other);
    await service.add(OCUK);
    await service.whenIdle();
    clock += 24 * HOUR;
    answers.set(SCAN, () => ({ status: 'blocked', until: new Date(clock + 24 * HOUR).toISOString() }));
    await refresh();
    answers.delete(SCAN);
    // Its other page there is left alone too, long after the block ends. Another shop isn't affected.
    clock += 72 * HOUR;
    expect(await due(service)).toBe(1);
    expect(asked.at(-1)).toBe(OCUK);

    // Asked for by hand, and allowed again.
    await refresh();
    clock += 24 * HOUR;
    expect(await due(service)).toBe(3);
  });

  it("never asks for a page the shop's rules forbid", async () => {
    const { service, refresh } = await withProduct();
    answers.set(SCAN, () => ({ status: 'failed', reason: 'robots_disallowed', checkedAt: iso() }));
    await refresh();
    clock += 72 * HOUR;
    expect(await due(service)).toBe(0);
  });

  it('checks a reading from the future once, not over and over', async () => {
    const { service } = await withProduct();
    // The clock was a year ahead, and whatever is asked says so still.
    const ahead = ok(SCAN, 100);
    answers.set(SCAN, () => ahead);
    clock -= 365 * 24 * HOUR;
    expect([await due(service), await due(service)]).toEqual([1, 0]);
  });

  it('does nothing when switched off, and remembers that', async () => {
    const { service } = await withProduct();
    expect((await service.status()).dailyChecks).toBe(true);
    expect((await service.setDailyChecks(false)).dailyChecks).toBe(false);
    clock += 48 * HOUR;
    const restarted = start();
    expect((await restarted.status()).dailyChecks).toBe(false);
    expect([await due(service), await due(restarted)]).toEqual([0, 0]);
    await restarted.setDailyChecks(true);
    expect(await due(restarted)).toBe(1);
  });

  it('opens a file saved before targets and daily checks existed', async () => {
    await withProduct();
    const old = await saved();
    delete old.dailyChecks;
    delete old.products[0].target;
    await writeFile(path(), JSON.stringify(old));
    const service = start();
    expect(await service.list()).toMatchObject([{ target: null, ranked: [{ price: { amount: 10_000 } }] }]);
    expect((await service.status()).dailyChecks).toBe(true);
  });
});

it('reports which shops are blocked', async () => {
  const { ok: up, shops } = await start().status();
  expect(up).toBe(true);
  expect(shops.filter((s) => s.blockedUntil).map((s) => s.retailer)).toEqual(['argos']);
  expect(shops).toHaveLength(4);
});
