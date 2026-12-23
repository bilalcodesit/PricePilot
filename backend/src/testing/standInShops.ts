import { Socket } from 'node:net';

/**
 * Pretend shops for tests of the whole price server. Every page is written by
 * hand, and the product and prices are made up. Anything a test didn't expect
 * is refused and noted in `unexpected`, which each test must check is empty:
 * the fetcher turns an error into "couldn't reach the shop", so throwing isn't enough.
 */

/** The same made-up product at each shop: same barcode, brand and part number. */
const SSD = { name: 'Examplecorp Stand-In 2TB SSD', brand: 'Examplecorp', mpn: 'EX-2TB-STANDIN', gtin: '5012345678900' };

export const SCAN_URL = 'https://www.scan.co.uk/products/examplecorp-stand-in-2tb-ssd';
export const OVERCLOCKERS_URL = 'https://www.overclockers.co.uk/examplecorp-stand-in-2tb-ssd/HD-0EX-AM.html';
export const CURRYS_URL = 'https://www.currys.co.uk/products/examplecorp-stand-in-2tb-ssd-10999999.html';

type Product = Partial<typeof SSD>;

const page = (head: string, body: string) =>
  `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><link rel="icon" href="data:,">${head}</head><body>${body}</body></html>`;
const jsonLd = (p: Product, sku: string, price: string) =>
  `<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: p.name,
    sku,
    mpn: p.mpn,
    gtin: p.gtin,
    brand: { '@type': 'Brand', name: p.brand },
    offers: { '@type': 'Offer', price, priceCurrency: 'GBP', availability: 'https://schema.org/InStock' },
  })}</script>`;

/** Scan publishes its data as attributes, and its barcode only in a table. */
export function scanPage(price: string, over: Product = {}): string {
  const p = { ...SSD, ...over };
  return page(
    `<title>${p.name}</title><link rel="canonical" href="${SCAN_URL}">`,
    `<section itemscope itemtype="http://schema.org/Product">
      <meta itemprop="brand" content="${p.brand}"><b itemprop="sku">LN000001</b><b itemprop="mpn">${p.mpn}</b>
      <h1 itemprop="name">${p.name}</h1>
      <div class="product-prices"><span class="price">£${price}</span></div>
      <div itemprop="offers" itemscope itemtype="http://schema.org/Offer">
        <meta itemprop="priceCurrency" content="GBP"><meta itemprop="price" content="${price}">
        <link itemprop="availability" href="http://schema.org/InStock">
      </div>
    </section>
    <table><tr><td>Scan Code</td><td>LN000001</td></tr><tr><td>GTIN</td><td>${p.gtin}</td></tr></table>`,
  );
}
export function overclockersPage(price: string, over: Product = {}): string {
  const p = { ...SSD, ...over };
  return page(
    `<title>${p.name}</title>${jsonLd(p, 'HD-0EX-AM', price)}`,
    `<h1>${p.name}</h1><div class="product-detail-cta-box" data-pid="HD-0EX-AM"><div class="js-price">£${price}</div></div>`,
  );
}
/** `sku` is the number at the end of the page's address. */
export function currysPage(price: string, sku = '10999999', over: Product = {}): string {
  const p = { ...SSD, ...over };
  return page(`<title>${p.name}</title>${jsonLd(p, sku, price)}`, `<h1>${p.name}</h1><p>£${price}</p>`);
}

type Reply = () => Response;
export const html = (body: string): Reply => () => new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } });
export const refusal: Reply = () => new Response('Access denied', { status: 403, headers: { 'content-type': 'text/html' } });
const robots: Reply = () => new Response('User-agent: *\nDisallow: /private', { headers: { 'content-type': 'text/plain' } });

export interface StandInShops {
  /** What each address answers, exactly as written: the same address with a query string isn't here. */
  pages: Record<string, Reply>;
  /** Give this to the price server in place of the real fetch. */
  fetch: typeof fetch;
  /** Every request, in order. */
  requests: { url: string; at: number; end: number }[];
  /** Requests nobody planned for. Must be empty. */
  unexpected: string[];
}

export function createStandInShops(pages: Record<string, Reply>, now: () => number = Date.now): StandInShops {
  const all: Record<string, Reply> = { ...pages };
  for (const url of [SCAN_URL, OVERCLOCKERS_URL, CURRYS_URL]) all[`${new URL(url).origin}/robots.txt`] ??= robots;
  const requests: StandInShops['requests'] = [];
  const unexpected: string[] = [];
  return {
    pages: all,
    requests,
    unexpected,
    fetch: async (input) => {
      const url = String(input);
      const request = { url, at: now(), end: now() };
      requests.push(request);
      const reply = Object.hasOwn(all, url) ? all[url] : undefined;
      if (!reply) {
        unexpected.push(url);
        throw new Error(`No stand-in for ${url}`);
      }
      await new Promise((done) => setImmediate(done));
      request.end = now();
      return reply();
    },
  };
}

const LOCAL = new Set(['127.0.0.1', '::1', 'localhost']);

/**
 * The safety net: this whole process may only connect to this computer. If the
 * stand-in fetch were ever left out, the real one would be stopped here, before
 * the name is even looked up. Returns a function that undoes it.
 */
export function refuseInternet(unexpected: string[]): () => void {
  const connect = Socket.prototype.connect;
  Socket.prototype.connect = function (this: Socket, ...args: unknown[]) {
    // Node passes its own calls on as one [options, callback] list.
    const [first, second] = (Array.isArray(args[0]) ? args[0] : args) as unknown[];
    const { host, path } = (typeof first === 'object' && first ? first : { host: second }) as { host?: unknown; path?: unknown };
    const isLocal = typeof host !== 'string' || LOCAL.has(host);
    if (path || isLocal) return Reflect.apply(connect, this, args) as Socket;
    unexpected.push(`connection to ${host}`);
    process.nextTick(() => this.destroy(new Error(`Tests may not contact ${host}`)));
    return this;
  } as typeof connect;
  return () => void (Socket.prototype.connect = connect);
}
