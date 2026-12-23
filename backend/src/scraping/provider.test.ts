import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { PageProduct, PageReading } from '@pricepilot/shared';
import type { PageReader } from '@pricepilot/extraction';
import { describe, expect, it, vi } from 'vitest';
import type { FetchedPage } from './contract';
import { createScrapingProvider } from './provider';

// Made-up pages and readers. Nothing here came from a real shop.
const URL_SCAN = 'https://www.scan.co.uk/products/a-drive';
const FETCHED = '2026-12-22T10:00:00.000Z';
const PRODUCT: PageProduct = {
  title: ' A drive ',
  brand: 'Acme',
  identifiers: { gtin: '8806094215038', mpn: 'AB-1234', retailerSku: 'LN1' },
  price: { amount: 39_599, currency: 'GBP' },
  deliveryCost: null,
  availability: 'in_stock',
  confidence: 'high',
};

function setup(o: { page?: Partial<FetchedPage>; read?: PageReader['read']; isProductPage?: boolean } = {}) {
  const page = { status: 'ok', html: '<h1>A drive</h1>', finalUrl: URL_SCAN, fetchedAt: FETCHED, fromCache: false, ...o.page } as FetchedPage;
  const fetchPage = vi.fn(async (_url: string) => page);
  const read = vi.fn(o.read ?? ((): PageReading => ({ status: 'product', product: PRODUCT })));
  const asked: string[] = [];
  const provider = createScrapingProvider({
    fetcher: { fetchPage, blockedUntil: async () => null },
    readerFor: (retailer) => {
      asked.push(retailer);
      return retailer === 'argos' ? null : { retailer, isProductPage: () => o.isProductPage ?? true, read };
    },
    now: () => new Date('2026-12-22T12:00:00.000Z'),
  });
  return { provider, fetchPage, read, asked };
}
const reading = (over: Record<string, unknown>) => () => ({ status: 'product', product: { ...PRODUCT, ...over } }) as PageReading;
const offerFrom = async (over: Record<string, unknown>) => {
  const r = await setup({ read: reading(over) }).provider.fetchListing(URL_SCAN);
  if (r.status !== 'ok') throw new Error(JSON.stringify(r));
  return r.offer;
};

describe('createScrapingProvider', () => {
  it('reads a page into a scraped offer, dated when it was fetched', async () => {
    const finalUrl = 'https://www.scan.co.uk/products/moved';
    const { provider } = setup({ page: { finalUrl, fromCache: true } });
    expect(await provider.fetchListing(URL_SCAN)).toEqual({
      status: 'ok',
      fromCache: true,
      offer: {
        ...PRODUCT,
        title: 'A drive',
        providerId: 'shop-pages',
        retailer: 'scan',
        modelNumber: 'AB-1234',
        url: finalUrl,
        source: 'scraped',
        verifiedAt: FETCHED,
      },
    });
    expect(provider).toMatchObject({ id: 'shop-pages', source: 'scraped' });
    expect(provider.retailers).not.toContain('amazon_uk');
    expect(await provider.findOffers({ identifiers: {} })).toEqual([]);
  });

  it.each(['https://www.amazon.co.uk/dp/B0', 'http://www.scan.co.uk/products/a', 'https://scan.co.uk.evil.com/a', 'nonsense'])(
    'never fetches %s',
    async (url) => {
      const { provider, fetchPage } = setup();
      expect(await provider.fetchListing(url)).toMatchObject({ status: 'failed', reason: 'unsupported_url' });
      expect(fetchPage).not.toHaveBeenCalled();
    },
  );

  it('passes on blocked and failed', async () => {
    const blocked = { status: 'blocked', until: '2026-12-23T10:00:00.000Z' } as const;
    const failed = { status: 'failed', reason: 'timeout', checkedAt: FETCHED } as const;
    for (const page of [blocked, failed]) {
      const { provider, fetchPage } = setup();
      fetchPage.mockResolvedValue(page);
      expect(await provider.fetchListing(URL_SCAN)).toEqual(page);
    }
    const { provider, fetchPage } = setup();
    fetchPage.mockRejectedValue(new Error('x'));
    expect(await provider.fetchListing(URL_SCAN)).toMatchObject({ status: 'failed', reason: 'network_error' });
  });

  it.each(['https://www.overclockers.co.uk/a', 'https://www.amazon.co.uk/dp/B0', 'http://www.scan.co.uk/products/a', 'https://evil.com/'])(
    'takes no price from a redirect to %s',
    async (finalUrl) => {
      const { provider, read } = setup({ page: { finalUrl } });
      expect(await provider.fetchListing(URL_SCAN)).toMatchObject({ status: 'failed', reason: 'bad_redirect' });
      expect(read).not.toHaveBeenCalled();
    },
  );

  it('is unreadable without a reader, away from a product page, or when the reader says so or crashes', async () => {
    const none = { status: 'unreadable', reason: 'no_product_data', checkedAt: FETCHED };
    const argos = 'https://www.argos.co.uk/product/1';
    expect(await setup({ page: { finalUrl: argos } }).provider.fetchListing(argos)).toEqual(none);

    const home = setup({ isProductPage: false });
    expect(await home.provider.fetchListing(URL_SCAN)).toEqual(none);
    expect(home.read).not.toHaveBeenCalled();

    const unsure = setup({ read: () => ({ status: 'unreadable', reason: 'ambiguous_price' }) });
    expect(await unsure.provider.fetchListing(URL_SCAN)).toEqual({ ...none, reason: 'ambiguous_price' });

    const crash = setup({ read: () => { throw new RangeError('stack'); } });
    expect(await crash.provider.fetchListing(URL_SCAN)).toEqual(none);
  });

  it.each([
    null,
    { amount: 0, currency: 'GBP' },
    { amount: 1.5, currency: 'GBP' },
    { amount: Number.NaN, currency: 'GBP' },
    { amount: 5_000_001, currency: 'GBP' },
    { amount: 100, currency: 'EUR' },
  ])('refuses the price %j', async (price) => {
    const r = await setup({ read: reading({ price }) }).provider.fetchListing(URL_SCAN);
    expect(r).toMatchObject({ status: 'unreadable', reason: 'invalid_price' });
  });

  it('tidies everything else a page says, and never turns unknown delivery into free', async () => {
    expect((await offerFrom({ deliveryCost: undefined })).deliveryCost).toBeNull();
    expect((await offerFrom({ deliveryCost: { amount: -1, currency: 'GBP' } })).deliveryCost).toBeNull();
    expect((await offerFrom({ deliveryCost: { amount: 0, currency: 'GBP' } })).deliveryCost).toEqual({ amount: 0, currency: 'GBP' });
    expect((await offerFrom({ availability: 'maybe' })).availability).toBe('unknown');
    expect((await offerFrom({ title: 'x'.repeat(999) })).title).toHaveLength(300);
    const ids = { gtin: '8806094215039', mpn: 'x'.repeat(61), retailerSku: ' ' };
    expect(await offerFrom({ identifiers: ids })).toMatchObject({ identifiers: {}, modelNumber: null });
    const untitled = await setup({ read: reading({ title: ' ' }) }).provider.fetchListing(URL_SCAN);
    expect(untitled).toMatchObject({ status: 'unreadable', reason: 'no_product_data' });
  });

  it('runs no page scripts, requests nothing, and closes the page', async () => {
    let hits = 0;
    const server = createServer((_, res) => (hits++, res.end()));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    let title: string | null = null;
    let page: Window | undefined;
    let close: ReturnType<typeof vi.spyOn> | undefined;
    const { provider } = setup({
      page: {
        html: `<meta http-equiv="refresh" content="0;url=${at}/r"><link rel="stylesheet" href="${at}/c"><style>@import "${at}/i";</style>
          <h1>before</h1><img src="${at}/p" onerror="document.querySelector('h1').textContent='after'"><iframe src="${at}/f"></iframe>
          <script src="${at}/s"></script><script>document.querySelector('h1').textContent='after'</script>`,
      },
      read: (doc) => {
        title = doc.querySelector('h1')!.textContent;
        // Kept open for now, or closing would hide any request the page was about to make.
        page = doc.defaultView!;
        close = vi.spyOn(page, 'close').mockImplementation(() => {});
        throw new Error('closed even after a crash');
      },
    });
    await provider.fetchListing(URL_SCAN);
    await new Promise((done) => setTimeout(done, 200));
    await new Promise((done) => server.close(done));
    expect(title).toBe('before');
    expect(hits).toBe(0);
    expect(close).toHaveBeenCalledOnce();
    close!.mockRestore();
    page!.close();
  });

  it.each([
    ['nested very deeply', '<div>'.repeat(200_000)],
    ['made of too many tags', '<br>'.repeat(300_000)],
    ['nested, with stray end tags to hide it', '<div></x>'.repeat(200)],
    ['nested through formatting tags', '<b><div></b>'.repeat(200)],
    ['nested tables, with end tags that do nothing inside them', '<div><table><tr><td></div>'.repeat(200)],
    ['made of shapes that never end', `<svg>${'<path d="M0 0">'.repeat(200)}`],
    ['mostly CSS', `<style>${'a{b:c}'.repeat(100_000)}</style>`],
    ['full of CSS in many blocks', '<style>a{color:red}</style>'.repeat(10_000) + `<STYLE>${'a{b:c}'.repeat(80_000)}`],
    ['enormous', 'x'.repeat(5_000_001)],
  ])('turns away a page that is %s, without parsing it', async (_, html) => {
    const { provider, read } = setup({ page: { html } });
    expect(await provider.fetchListing(URL_SCAN)).toMatchObject({ status: 'failed', reason: 'too_large' });
    expect(read).not.toHaveBeenCalled();
  });

  it.each([
    ['icons and formatting', '<div><svg><path d="M0 0"/><path d="M1 1"></path></svg><b>x</b><a href="/">y</a></div>'.repeat(2_000)],
    ['tables', '<table><tr><td>Colour<td>Black</table>'.repeat(2_000)],
    ['stray and missing end tags', '<div><span>x</div></section>'.repeat(3_000)],
    ['some CSS of its own', `<style>${'.a{color:red}'.repeat(5_000)}</style>`],
  ])('accepts an ordinary long page with %s', async (_, html) => {
    const { provider } = setup({ page: { html } });
    expect((await provider.fetchListing(URL_SCAN)).status).toBe('ok');
  });

  it('accepts an ordinary long page that leaves out end tags', async () => {
    const { provider } = setup({ page: { html: `<ul>${'<li>x<p>y<br><img>'.repeat(3_000)}</ul>` } });
    expect((await provider.fetchListing(URL_SCAN)).status).toBe('ok');
  });
});

it('refuses a Currys price the page text does not confirm, as nobody is there to check it', async () => {
  const url = 'https://www.currys.co.uk/products/a-drive-10239123.html';
  const ask = async (confidence: string) =>
    (await setup({ page: { finalUrl: url }, read: reading({ confidence }) }).provider.fetchListing(url)).status;
  expect(await ask('medium')).toBe('unreadable');
  expect(await ask('high')).toBe('ok');
});
