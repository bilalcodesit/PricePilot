import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { scanReader } from './scan';

/** A real page, trimmed. Every other case below is this page with a small edit made in the test. */
const REAL = readFileSync(new URL('./fixtures/scan-product.html', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const PAGE =
  'https://www.scan.co.uk/products/2tb-samsung-990-pro-m2-2280-pcie-40-x4-nvme-ssd-mlc-3d-v-nand-7450mb-s-read-6900mb-s-write-pc-ps5';

const read = (html = REAL, url = PAGE) => scanReader.read(new JSDOM(html).window.document, new URL(url));
/** Fails if the text isn't there, so an edit can't silently do nothing. */
function edit(...changes: [from: string, to: string][]): string {
  return changes.reduce((html, [from, to]) => {
    if (!html.includes(from)) throw new Error(`Not in the page: ${from}`);
    return html.replaceAll(from, to);
  }, REAL);
}
const PRICE = '<span itemprop="price" content="395.99"></span>';
const OFFER_CONDITION = 'content="http://schema.org/NewCondition"';
const PRICES = '<div class="product-prices">';
const TITLE = 'Samsung 990 PRO 2TB M.2 PCIe 4.0 NVMe SSD/Solid State Drive PC/PS5</h1>';

describe('addresses', () => {
  it('recognises product pages only', () => {
    const is = (path: string) => scanReader.isProductPage(new URL(path, PAGE));
    expect(is(PAGE)).toBe(true);
    expect(is(`${PAGE}/?utm_source=x`)).toBe(true);
    for (const p of ['/', '/products', '/products/', '/products/a/b', '/shop/computer-hardware/all', '/search?q=ssd']) expect(is(p), p).toBe(false);
  });
});

describe('the real page', () => {
  it('is read in full', () => {
    expect(read()).toEqual({
      status: 'product',
      product: {
        title: 'Samsung 990 PRO 2TB M.2 PCIe 4.0 NVMe SSD/Solid State Drive PC/PS5',
        brand: 'Samsung',
        identifiers: { gtin: '887276638348', mpn: 'MZ-V9P2T0BW', retailerSku: 'LN130047' },
        price: { amount: 39599, currency: 'GBP' },
        deliveryCost: null,
        availability: 'in_stock',
        confidence: 'high',
      },
    });
  });
  it('still shows the was price and other products the reader has to ignore', () => {
    for (const s of ['wasPrice', 'frequentlyBoughtTogether', 'Free Delivery On Basket']) expect(REAL).toContain(s);
  });
});

describe('edited copies', () => {
  const related = (inner: string) => edit(['<div class="frequentlyBoughtTogether">', `<div class="frequentlyBoughtTogether">${inner}`]);

  it('ignores a related product with its own data', () => {
    const other = `<div itemscope itemtype="http://schema.org/Product"><h1 itemprop="name">Other</h1><b itemprop="mpn">OTHER</b>
      <div class="product-prices"><span class="price">£5.00</span></div>
      <div itemprop="offers" itemscope itemtype="http://schema.org/Offer"><i itemprop="price" content="5.00"></i></div></div>`;
    expect(read(related(other))).toEqual(read());
    expect(read(edit(['<body>', `<body>${other}`]))).toMatchObject({ status: 'unreadable', reason: 'product_mismatch' });
    expect(read(edit(['<body>', `<body>${other.replaceAll('h1', 'h3')}`]))).toEqual(read());
  });

  it.each([
    ['http://schema.org/OutOfStock', 'out_of_stock'],
    ['http://schema.org/PreOrder', 'preorder'],
    ['http://schema.org/Mystery', 'unknown'],
  ])('maps stock %s', (to, availability) => {
    expect(read(edit(['http://schema.org/InStock', to]))).toMatchObject({ product: { availability } });
  });
  it('does not call it in stock when the wording says pre-order', () => {
    expect(read(edit(['Add To Basket', 'Pre-order']))).toMatchObject({ product: { availability: 'unknown' } });
  });

  it('ignores an old price even if it is styled like the current one', () => {
    expect(read(edit(['<span class="wasPrice">', '<span class="wasPrice"><b class="price">£439.99</b>']))).toEqual(read());
  });

  it('is less sure when no price is shown by the heading', () => {
    expect(read(edit([PRICES, '<div>']))).toMatchObject({ product: { price: { amount: 39599 }, confidence: 'medium' } });
  });

  it('leaves out a GTIN that is wrong or given twice', () => {
    for (const to of ['887276638349', '887276638348</td></tr><tr><td>EAN</td><td>8806094215038']) {
      const r = read(edit(['887276638348', to]));
      expect(r.status === 'product' && r.product.identifiers).toEqual({ mpn: 'MZ-V9P2T0BW', retailerSku: 'LN130047' });
    }
  });

  it('ignores a GTIN in a table about another product', () => {
    const r = read(edit(['Scan Code</td>\n<td>\nLN130047', 'Scan Code</td>\n<td>\nLN999999']));
    expect(r.status === 'product' && r.product.identifiers).not.toHaveProperty('gtin');
  });

  it.each([
    ['no product data', edit(['schema.org/Product"', 'schema.org/Thing"']), 'no_product_data'],
    ['an address for another product', edit(['rel="canonical"', 'rel="other"']), 'product_mismatch'],
    ['a refurbished condition', edit([OFFER_CONDITION, 'content="http://schema.org/RefurbishedCondition"']), 'product_mismatch'],
    ['an open-box name', edit([TITLE, `Open Box ${TITLE}`]), 'product_mismatch'],
    ['a bundle', edit([TITLE, `Bundle: ${TITLE}`]), 'product_mismatch'],
    ['two published prices', edit([PRICE, `${PRICE}<span itemprop="price" content="329.99"></span>`]), 'ambiguous_price'],
    ['a published price that is not the one shown, such as ex VAT', edit([PRICE, '<span itemprop="price" content="329.99"></span>']), 'ambiguous_price'],
    ['a second current price', edit([PRICES, `${PRICES}<span class="price">£379.99</span>`]), 'ambiguous_price'],
    ['a "from" price', edit([PRICES, `${PRICES}From `]), 'ambiguous_price'],
    ['a price range', edit(['schema.org/Offer" itemprop', 'schema.org/AggregateOffer" itemprop']), 'ambiguous_price'],
    ['a price marked ex VAT', edit([PRICES, `${PRICES}Ex VAT `]), 'invalid_price'],
    ['euros', edit(['content="GBP"', 'content="EUR"']), 'invalid_price'],
    ['no price', edit([PRICE, '']), 'invalid_price'],
  ])('refuses %s', (_n, html, reason) => {
    expect(read(html)).toEqual({ status: 'unreadable', reason });
  });

  it('refuses a page whose own address is a different product', () => {
    expect(read(REAL, 'https://www.scan.co.uk/products/1tb-samsung-990-pro')).toEqual({ status: 'unreadable', reason: 'product_mismatch' });
  });
});
