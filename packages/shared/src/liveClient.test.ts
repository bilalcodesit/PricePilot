import { afterEach, describe, expect, it, vi } from 'vitest';
import { LIVE_API_URL, LiveError, type LiveClient, type LiveProductView } from './live';
import { createLiveClient, loadProduct, normaliseLiveProduct, normaliseLiveStatus } from './liveClient';

// Made-up products and prices, not readings from a shop.
const AT = '2026-12-22T12:00:00.000Z';
const latest = (amount: number, deliveryCost: number | null) => ({
  title: 'Example SSD 2TB',
  brand: 'Example',
  identifiers: { mpn: 'EX-2TB', retailerSku: 'X1' },
  price: { amount, currency: 'GBP' as const },
  deliveryCost: deliveryCost === null ? null : { amount: deliveryCost, currency: 'GBP' as const },
  availability: 'in_stock' as const,
  confidence: 'high' as const,
  source: 'scraped' as const,
  checkedAt: AT,
});
const SCAN = 'https://www.scan.co.uk/products/example-ssd';
const OCUK = 'https://www.overclockers.co.uk/example-ssd.html';

function view(): LiveProductView {
  const ranked = (id: string, retailer: 'scan' | 'overclockers', url: string, amount: number, isCheapest: boolean) => ({
    id,
    productId: 'p1',
    retailer,
    url,
    price: { amount, currency: 'GBP' as const },
    deliveryCost: { amount: 500, currency: 'GBP' as const },
    availability: 'in_stock' as const,
    source: 'scraped' as const,
    lastVerifiedAt: AT,
    retailerName: retailer === 'scan' ? 'Scan' : 'Overclockers UK',
    total: { amount: amount + 500, currency: 'GBP' as const },
    comparableAmount: amount + 500,
    isCheapest,
  });
  const base = { addedAt: AT, problem: null, stale: false, checking: false };
  return {
    id: 'p1',
    name: 'Example SSD 2TB',
    brand: 'Example',
    addedAt: AT,
    target: null,
    listings: [
      { ...base, id: 'l1', retailer: 'scan', url: SCAN, latest: latest(10000, 500), match: 'reference' },
      { ...base, id: 'l2', retailer: 'overclockers', url: OCUK, latest: latest(11000, 500), match: 'mpn' },
    ],
    ranked: [ranked('l1', 'scan', SCAN, 10000, true), ranked('l2', 'overclockers', OCUK, 11000, false)],
    beforeDelivery: false,
    history: [{ date: '2026-12-22', price: 10000 }],
  };
}

/** A copy of the good product with one thing changed, e.g. set('listings.0.url', …). */
function set(path: string, value: unknown): unknown {
  const copy = structuredClone(view()) as unknown;
  const keys = path.split('.');
  const last = keys.pop()!;
  const parent = keys.reduce((o, k) => (o as Record<string, unknown>)[k], copy) as Record<string, unknown>;
  parent[last] = value;
  return copy;
}

describe('normaliseLiveProduct', () => {
  it('accepts a good product and drops anything extra', () => {
    expect(normaliseLiveProduct(view())).toEqual(view());
    expect(normaliseLiveProduct(set('extra', 1))).toEqual(view());
    expect(normaliseLiveProduct(set('listings.0.latest.extra', '<script>'))).toEqual(view());
  });

  it('accepts a page that has not been read, and each kind of problem', () => {
    const fresh = { ...view(), name: null, brand: null, ranked: [], history: [], listings: [view().listings[0]!] };
    for (const problem of [
      null,
      { kind: 'blocked', until: AT },
      { kind: 'unreadable', reason: 'ambiguous_price', at: AT },
      { kind: 'failed', reason: 'robots_unreadable', at: AT },
    ]) {
      const p = { ...fresh, listings: [{ ...fresh.listings[0], latest: null, problem }] };
      expect(normaliseLiveProduct(p)).toEqual(p);
    }
  });

  it('accepts a target, reached or not, and refuses a bad one', () => {
    for (const reachedAt of [null, AT]) {
      const p = { ...view(), target: { amount: 9900, setAt: AT, reachedAt } };
      expect(normaliseLiveProduct(p)).toEqual(p);
    }
    for (const bad of [undefined, 9900, {}, { amount: 0, setAt: AT, reachedAt: null }, { amount: 99.5, setAt: AT, reachedAt: null }, { amount: 9900, setAt: 'today', reachedAt: null }, { amount: 9900, setAt: AT }]) {
      expect(normaliseLiveProduct(set('target', bad))).toBeNull();
    }
  });

  it('keeps unknown delivery unknown, and ranks on item price', () => {
    const p = view();
    p.beforeDelivery = true;
    p.listings[1]!.latest!.deliveryCost = null;
    Object.assign(p.ranked[1]!, { deliveryCost: null, total: null, comparableAmount: 11000 });
    p.ranked[0]!.comparableAmount = 10000;
    expect(normaliseLiveProduct(p)).toEqual(p);
    p.ranked[1]!.deliveryCost = { amount: 0, currency: 'GBP' };
    expect(normaliseLiveProduct(p)).toBeNull();
  });

  it("takes a shop's name from our own list", () => {
    expect(normaliseLiveProduct(set('ranked.0.retailerName', 'Evil Shop'))?.ranked[0]!.retailerName).toBe('Scan');
  });

  it.each<[string, unknown]>([
    ['id', '../x'],
    ['name', ''],
    ['name', 'x'.repeat(301)],
    ['name', undefined],
    ['brand', 'x'.repeat(81)],
    ['addedAt', 'yesterday'],
    ['addedAt', '2026-02-30T12:00:00.000Z'],
    ['beforeDelivery', 'false'],
    ['listings', []],
    ['listings', null],
    ['listings', Array.from({ length: 9 }, (_, i) => ({ ...view().listings[0]!, id: `l${i}` }))],
    ['listings.1.id', 'l1'],
    ['listings.0.retailer', 'amazon_uk'],
    ['listings.0.retailer', 'overclockers'],
    ['listings.0.url', 'http://www.scan.co.uk/p'],
    ['listings.0.url', 'javascript:alert(1)//www.scan.co.uk'],
    ['listings.0.url', 'https://www.scan.co.uk.evil.example/p'],
    ['listings.0.url', 'https://me:pw@www.scan.co.uk/p'],
    ['listings.0.url', `https://www.scan.co.uk/${'a'.repeat(2048)}`],
    ['listings.0.match', 'probably'],
    ['listings.0.stale', undefined],
    ['listings.0.checking', 1],
    ['listings.0.latest', undefined],
    ['listings.0.latest.source', 'live'],
    ['listings.0.latest.source', 'demo'],
    ['listings.0.latest.title', 'x'.repeat(301)],
    ['listings.0.latest.price.amount', 100.5],
    ['listings.0.latest.price.amount', '10000'],
    ['listings.0.latest.price.amount', 0],
    ['listings.0.latest.price.amount', 5_000_001],
    ['listings.0.latest.price.currency', 'USD'],
    ['listings.0.latest.deliveryCost', undefined],
    ['listings.0.latest.deliveryCost', { amount: -1, currency: 'GBP' }],
    ['listings.0.latest.availability', 'maybe'],
    ['listings.0.latest.availability', 'toString'],
    ['listings.0.latest.confidence', 'low'],
    ['listings.0.latest.checkedAt', null],
    ['listings.0.latest.identifiers', null],
    ['listings.0.latest.identifiers.gtin', '1234567890123'],
    ['listings.0.latest.identifiers.mpn', 'x'.repeat(61)],
    ['listings.0.problem', undefined],
    ['listings.0.problem', { kind: 'other', at: AT }],
    ['listings.0.problem', { kind: 'blocked' }],
    ['listings.0.problem', { kind: 'unreadable', reason: 'timeout', at: AT }],
    ['listings.0.problem', { kind: 'failed', reason: 'ambiguous_price', at: AT }],
    // A ranked price must come from a listing we may rank, and agree with it.
    ['listings.1.match', 'unconfirmed'],
    ['listings.1.match', 'unknown'],
    ['listings.1.stale', true],
    ['listings.1.latest', null],
    ['ranked.1.id', 'l9'],
    ['ranked.1.id', 'l1'],
    ['ranked.0.productId', 'p2'],
    ['ranked.0.retailer', 'argos'],
    ['ranked.0.url', 'https://evil.example/'],
    ['ranked.0.source', 'demo'],
    ['ranked.0.price.amount', 9000],
    ['ranked.0.deliveryCost.amount', 0],
    ['ranked.0.total.amount', 10000],
    ['ranked.0.total', null],
    ['ranked.0.comparableAmount', 1],
    ['ranked.0.lastVerifiedAt', 'now'],
    ['ranked.1.isCheapest', true],
    ['ranked.0.isCheapest', 'yes'],
    ['ranked.0.availability', 'limited_stock'],
    ['history', {}],
    ['history.0.date', '2026-13-01'],
    ['history.0.price', 1.5],
    ['history.0.price', 0],
  ])('refuses %s = %j', (path, value) => {
    expect(normaliseLiveProduct(set(path, value))).toBeNull();
  });

  it('never calls something out of stock the cheapest', () => {
    const p = view();
    p.listings[0]!.latest!.availability = 'out_of_stock';
    p.ranked[0]!.availability = 'out_of_stock';
    expect(normaliseLiveProduct(p)).toBeNull();
  });
});

it('checks the status reply', () => {
  const good = { ok: true, dailyChecks: true, shops: [{ retailer: 'argos', blockedUntil: AT }, { retailer: 'scan', blockedUntil: null }] };
  expect(normaliseLiveStatus(good)).toEqual(good);
  for (const bad of [
    null,
    { ...good, ok: false },
    { ok: true },
    { ok: true, shops: [] },
    { ok: true, dailyChecks: true, shops: [{ retailer: 'amazon_uk', blockedUntil: null }] },
    { ok: true, dailyChecks: true, shops: [{ retailer: 'scan' }] },
    { ok: true, dailyChecks: true, shops: [good.shops[1], good.shops[1]] },
  ]) {
    expect(normaliseLiveStatus(bad)).toBeNull();
  }
});

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
/** A client whose server always gives this answer, and a record of what was sent. */
function clientFor(answer: () => Response | Promise<Response>, timeoutMs?: number) {
  const fake = vi.fn<typeof fetch>(async () => answer());
  return { fake, client: createLiveClient({ fetch: fake, timeoutMs }) };
}
const failure = (p: Promise<unknown>): Promise<LiveError> =>
  p.then(
    () => Promise.reject(new Error('should have failed')),
    (e: unknown) => (expect(e).toBeInstanceOf(LiveError), e as LiveError),
  );

describe('createLiveClient', () => {
  const products = { products: [view()] };
  it.each<[string, (c: LiveClient) => Promise<unknown>, string, string, unknown, number, unknown, unknown]>([
    ['status', (c) => c.status(), 'GET', '/api/status', undefined, 200, { ok: true, dailyChecks: true, shops: [] }, { ok: true, dailyChecks: true, shops: [] }],
    ['listProducts', (c) => c.listProducts(), 'GET', '/api/products', undefined, 200, products, [view()]],
    ['getProduct', (c) => c.getProduct('p1'), 'GET', '/api/products/p1', undefined, 200, view(), view()],
    ['addProduct', (c) => c.addProduct(SCAN), 'POST', '/api/products', { url: SCAN }, 201, view(), view()],
    ['addListing', (c) => c.addListing('p1', SCAN), 'POST', '/api/products/p1/listings', { url: SCAN }, 201, view(), view()],
    ['refreshProduct', (c) => c.refreshProduct('p1'), 'POST', '/api/products/p1/refresh', {}, 202, view(), view()],
    ['refreshAll', (c) => c.refreshAll(), 'POST', '/api/refresh', {}, 202, products, [view()]],
    ['setTarget', (c) => c.setTarget('p1', 9999), 'PUT', '/api/products/p1/target', { amount: 9999 }, 200, view(), view()],
    ['clearing a target', (c) => c.setTarget('p1', null), 'PUT', '/api/products/p1/target', { amount: null }, 200, view(), view()],
    ['setDailyChecks', (c) => c.setDailyChecks(false), 'PUT', '/api/settings', { dailyChecks: false }, 200, { ok: true, dailyChecks: false, shops: [] }, { ok: true, dailyChecks: false, shops: [] }],
    ['removeListing', (c) => c.removeListing('p1', 'l3'), 'DELETE', '/api/products/p1/listings/l3', undefined, 200, view(), view()],
  ])('%s', async (_n, call, method, path, body, status, reply, result) => {
    const { client, fake } = clientFor(() => json(status, reply));
    expect(fake).not.toHaveBeenCalled();
    expect(await call(client)).toEqual(result);
    const [url, init] = fake.mock.calls[0]!;
    expect(url).toBe(LIVE_API_URL + path);
    expect(init).toMatchObject({ method, credentials: 'omit', redirect: 'error', cache: 'no-store' });
    expect(init!.headers).toEqual({ 'X-PricePilot': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) });
    expect(init!.body && JSON.parse(init!.body as string)).toEqual(body);
    // An unexpected success status, or a wrong shape, is never passed on.
    expect((await failure(call(clientFor(() => json(206, reply)).client))).code).toBe('server_error');
    expect((await failure(call(clientFor(() => json(status, { nope: 1 })).client))).code).toBe('server_error');
  });

  it('understands "gone"', async () => {
    const { client } = clientFor(() => new Response(null, { status: 204 }));
    expect(await client.removeProduct('p1')).toBeUndefined();
    expect(await client.removeListing('p1', 'l1')).toBeNull();
    expect((await failure(client.getProduct('p1'))).code).toBe('server_error');
    expect((await failure(clientFor(() => json(200, view())).client.removeProduct('p1'))).code).toBe('server_error');
  });

  it('refuses an answer about a different product, or a list with one bad entry', async () => {
    expect((await failure(clientFor(() => json(200, view())).client.getProduct('p2'))).code).toBe('server_error');
    const bad = { products: [view(), { ...view(), id: 'p2', history: null }] };
    expect((await failure(clientFor(() => json(200, bad)).client.listProducts())).code).toBe('server_error');
  });

  it('never sends an id that could change the address', async () => {
    const { client, fake } = clientFor(() => json(202, products));
    for (const id of ['..', '', 'a/b', '%2e%2e', 'a?b', 'a'.repeat(65)]) {
      for (const p of [
        client.getProduct(id),
        client.refreshProduct(id),
        client.removeProduct(id),
        client.addListing(id, SCAN),
        client.removeListing(id, 'l1'),
        client.removeListing('p1', id),
      ]) {
        expect((await failure(p)).code).toBe('not_found');
      }
    }
    expect(fake).not.toHaveBeenCalled();
  });

  it("passes on the server's own explanation", async () => {
    const { client } = clientFor(() => json(409, { error: { code: 'already_added', message: 'You already have it.' } }));
    expect(await failure(client.addProduct(SCAN))).toMatchObject({ code: 'already_added', message: 'You already have it.' });
  });

  it.each([
    { error: { code: 'not_running', message: 'x' } },
    { error: { code: 'constructor', message: 'x' } },
    { error: { code: 'not_found', message: 'x'.repeat(501) } },
    { error: { code: 'not_found' } },
    { error: null },
    null,
  ])('replaces an error it does not understand: %j', async (body) => {
    const e = await failure(clientFor(() => json(500, body)).client.listProducts());
    expect(e.code).toBe('server_error');
    expect(e.message.length).toBeGreaterThan(20);
  });

  it('copes with a reply that is not JSON', async () => {
    const { client } = clientFor(() => new Response('<html>', { status: 200 }));
    expect((await failure(client.listProducts())).code).toBe('server_error');
  });

  it('says how to start the server when nothing answers', async () => {
    const e = await failure(clientFor(() => Promise.reject(new TypeError('Failed to fetch'))).client.status());
    expect(e.code).toBe('not_running');
    expect(e.message).toContain('npm.cmd run server');
    expect(e.message).toContain('PowerShell');
  });

  it('gives up on a slow answer, including one that starts and then stalls', async () => {
    const stalled = () => new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode('{')) }));
    for (const answer of [() => new Promise<Response>(() => {}), stalled]) {
      const { client, fake } = clientFor(answer, 20);
      const e = await failure(client.listProducts());
      expect([e.code, /too long/.test(e.message)]).toEqual(['server_error', true]);
      expect(fake.mock.calls[0]![1]!.signal!.aborted).toBe(true);
    }
  });

  describe('without a fetch of its own', () => {
    afterEach(() => vi.unstubAllGlobals());
    it("uses the browser's, called the way browsers insist on", async () => {
      const client = createLiveClient();
      vi.stubGlobal('fetch', async function (this: unknown) {
        if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
        return json(200, { ok: true, dailyChecks: true, shops: [] });
      });
      expect(await client.status()).toEqual({ ok: true, dailyChecks: true, shops: [] });
    });
  });
});

describe('loadProduct', () => {
  it('shows sample data in demo mode without touching the server', async () => {
    const { client, fake } = clientFor(() => json(200, view()));
    expect(await loadProduct('amd-ryzen-7-7800x3d', 'demo', client)).toMatchObject({ mode: 'demo', result: { status: 'ok' } });
    expect(await loadProduct('p1', 'demo', client)).toMatchObject({ mode: 'demo', result: { status: 'not_found' } });
    expect(fake).not.toHaveBeenCalled();
  });
  it('never falls back to sample data in live mode', async () => {
    const { client } = clientFor(() => json(200, view()));
    expect(await loadProduct('p1', 'live', client)).toEqual({ mode: 'live', view: view() });
    const down = clientFor(() => Promise.reject(new TypeError('down'))).client;
    expect((await failure(loadProduct('amd-ryzen-7-7800x3d', 'live', down))).code).toBe('not_running');
  });
});

it('accepts a shop whose record cannot be read', () => {
  const status = { ok: true, dailyChecks: true, shops: [{ retailer: 'scan', blockedUntil: 'unknown' }] };
  expect(normaliseLiveStatus(status)).toEqual(status);
});
