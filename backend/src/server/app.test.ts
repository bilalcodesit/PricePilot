import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLiveClient, LiveError, type LiveClient, type LiveProductView } from '@pricepilot/shared';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  CURRYS_URL,
  OVERCLOCKERS_URL,
  SCAN_URL,
  createStandInShops,
  html,
  overclockersPage,
  refusal,
  refuseInternet,
  scanPage,
  type StandInShops,
} from '../testing/standInShops';
import { createPriceServer, type PriceServerOptions } from './app';
import { allowedOrigins } from './config';
import type { HttpServer } from './http';

// The whole price server, joined up as `npm run server` joins it, with the client
// both apps use. Only the shops and the time are pretend, and data goes in a temporary folder.
const HOUR = 60 * 60 * 1000;
/** Normally a few milliseconds, but a busy computer can be far slower. */
const WAIT_MS = 10_000;
vi.setConfig({ testTimeout: 3 * WAIT_MS });
const EXTENSION_ID = 'abcdefghijklmnopabcdefghijklmnop';
const DASHBOARD = 'http://localhost:5173';
const EXTENSION = `chrome-extension://${EXTENSION_ID}`;

let dir: string;
let clock: number;
let shops: StandInShops;
let server: HttpServer;
let url: string;
let problems: string[];
let allowInternet: () => void;

async function start(extra: Partial<PriceServerOptions> = {}) {
  server = createPriceServer({
    dataDir: dir,
    allowedOrigins: allowedOrigins(EXTENSION_ID).origins,
    port: 0,
    fetch: shops.fetch,
    now: () => clock,
    sleep: async (ms) => void (clock += ms),
    warn: (m) => problems.push(m),
    logError: (m) => problems.push(m),
    ...extra,
  });
  ({ url } = await server.start());
}
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pricepilot-server-'));
  clock = Date.parse('2026-12-22T12:00:00Z');
  problems = [];
  shops = createStandInShops(
    { [SCAN_URL]: html(scanPage('149.99')), [OVERCLOCKERS_URL]: html(overclockersPage('139.50')), [CURRYS_URL]: refusal },
    () => clock,
  );
  allowInternet = refuseInternet(shops.unexpected);
  await start();
});
afterEach(async () => {
  await server.stop();
  allowInternet();
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  expect(shops.unexpected).toEqual([]);
  expect(problems).toEqual([]);
});

/** Browsers add the Origin themselves; Node doesn't. */
const clientFrom = (origin: string): LiveClient =>
  createLiveClient({
    baseUrl: url,
    fetch: (input, init) => fetch(input, { ...init, headers: { ...(init?.headers as object), Origin: origin } }),
  });
/** Keep asking until the check is over, as the apps do. */
const checked = (id: string): Promise<LiveProductView> =>
  vi.waitFor(async () => {
    const view = await clientFrom(DASHBOARD).getProduct(id);
    expect(view.listings.some((l) => l.checking)).toBe(false);
    return view;
  }, WAIT_MS);
const asked = () => shops.requests.map((r) => r.url);
const robotsOf = (page: string) => `${new URL(page).origin}/robots.txt`;

it('reads the price of a pasted link, without sending its tracking codes to the shop', async () => {
  const added = await clientFrom(DASHBOARD).addProduct(`${SCAN_URL}?utm_source=mail&gclid=abc123#reviews`);
  expect(added).toMatchObject({ name: null, listings: [{ url: SCAN_URL, checking: true, latest: null }] });

  const view = await checked(added.id);
  expect(view).toMatchObject({ name: 'Examplecorp Stand-In 2TB SSD', brand: 'Examplecorp' });
  expect(view.ranked).toMatchObject([{ retailer: 'scan', price: { amount: 14999, currency: 'GBP' }, source: 'scraped', isCheapest: true }]);
  expect(view.history).toEqual([{ date: '2026-12-22', price: 14999 }]);

  expect(asked()).toEqual([robotsOf(SCAN_URL), SCAN_URL]);
  expect(asked().filter((u) => new URL(u).search || u.includes('?'))).toEqual([]);
  expect(shops.requests[1]!.at - shops.requests[0]!.end).toBeGreaterThanOrEqual(10_000);
  expect(await readFile(join(dir, 'tracked.json'), 'utf8')).not.toMatch(/utm_source|gclid/);
});

it('compares shops selling the same product, for the dashboard and the extension alike', async () => {
  const { id } = await clientFrom(DASHBOARD).addProduct(SCAN_URL);
  await clientFrom(DASHBOARD).addListing(id, OVERCLOCKERS_URL);
  const view = await checked(id);
  expect(view.listings.map((l) => l.match)).toEqual(['reference', 'gtin']);
  expect(view.ranked.map((o) => [o.retailerName, o.price.amount, o.isCheapest])).toEqual([
    ['Overclockers UK', 13950, true],
    ['Scan', 14999, false],
  ]);
  expect(await clientFrom(EXTENSION).listProducts()).toEqual([view]);
});

it('shows a different product without ranking it', async () => {
  shops.pages[OVERCLOCKERS_URL] = html(overclockersPage('9.99', { name: 'Examplecorp Cable', mpn: 'EX-CABLE', gtin: '4006381333931' }));
  const { id } = await clientFrom(DASHBOARD).addProduct(SCAN_URL);
  await clientFrom(DASHBOARD).addListing(id, OVERCLOCKERS_URL);
  const view = await checked(id);
  expect(view.listings[1]).toMatchObject({ match: 'unconfirmed', latest: { price: { amount: 999 } } });
  expect(view.ranked.map((o) => o.retailer)).toEqual(['scan']);
});

it('leaves a shop alone once it refuses, even after a restart, and still compares the others', async () => {
  const { id } = await clientFrom(DASHBOARD).addProduct(CURRYS_URL);
  await clientFrom(DASHBOARD).addListing(id, SCAN_URL);
  const view = await checked(id);
  expect(view.listings[0]).toMatchObject({ retailer: 'currys', latest: null, problem: { kind: 'blocked' } });
  expect(view.ranked.map((o) => o.retailer)).toEqual(['scan']);
  const { shops: status } = await clientFrom(DASHBOARD).status();
  expect(status.filter((s) => s.blockedUntil).map((s) => s.retailer)).toEqual(['currys']);

  const before = asked();
  expect(before.filter((u) => u.includes('currys'))).toEqual([robotsOf(CURRYS_URL), CURRYS_URL]);
  await server.stop();
  await start();
  await clientFrom(EXTENSION).refreshProduct(id);
  const other = await clientFrom(EXTENSION).addProduct(CURRYS_URL.replace('10999999', '10888888'));
  expect((await checked(other.id)).listings[0]!.problem).toEqual(view.listings[0]!.problem);
  expect((await checked(id)).ranked).toEqual(view.ranked);
  expect(asked()).toEqual(before);
});

it('reads a page again only after 6 hours, then records the new price', async () => {
  const client = clientFrom(DASHBOARD);
  const { id } = await client.addProduct(SCAN_URL);
  const first = await checked(id);
  shops.pages[SCAN_URL] = html(scanPage('129.99'));

  clock += 5 * HOUR;
  await client.refreshAll();
  expect((await checked(id)).listings).toEqual(first.listings);
  expect(shops.requests).toHaveLength(2);

  clock += HOUR;
  await client.refreshProduct(id);
  expect((await checked(id)).ranked[0]!.price.amount).toBe(12999);
  expect(asked()).toEqual([robotsOf(SCAN_URL), SCAN_URL, SCAN_URL]);
});

it('contacts no shop for an address it turns down, or a page that may not use it', async () => {
  const code = (work: Promise<unknown>) => work.then(() => 'worked', (e: unknown) => (e as LiveError).code);
  expect(await code(clientFrom(DASHBOARD).addProduct('https://www.amazon.co.uk/dp/B000000000'))).toBe('unsupported_url');
  expect(await code(clientFrom(DASHBOARD).addProduct('https://www.scan.co.uk/search?q=ssd'))).toBe('unsupported_url');
  expect(await code(clientFrom('https://www.scan.co.uk').addProduct(SCAN_URL))).toBe('forbidden');
  expect(await clientFrom(DASHBOARD).listProducts()).toEqual([]);
  expect(shops.requests).toEqual([]);
});

it('uses the readers it is given', async () => {
  await server.stop();
  await start({ readerFor: () => null });
  const { id } = await clientFrom(DASHBOARD).addProduct(SCAN_URL);
  expect((await checked(id)).listings[0]!.problem).toMatchObject({ kind: 'unreadable', reason: 'no_product_data' });
});

it('could not reach the internet even if the stand-in shops were left out', async () => {
  // .invalid never exists, so nothing could be reached even if this check were broken.
  await expect(fetch('https://shop.invalid/')).rejects.toThrow();
  await expect(fetch('http://192.0.2.1/')).rejects.toThrow();
  expect(shops.unexpected.splice(0)).toEqual(['connection to shop.invalid', 'connection to 192.0.2.1']);
});
