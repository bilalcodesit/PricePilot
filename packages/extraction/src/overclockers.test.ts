import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { overclockersReader } from './overclockers';

/** A real page, trimmed. Every other case below is this page with a small edit made in the test. */
const REAL = readFileSync(new URL('./fixtures/overclockers-product.html', import.meta.url), 'utf8');
const PAGE = 'https://www.overclockers.co.uk/samsung-990-pro-2tb-m.2-2280-pci-e-4.0-x4-nvme-1.3c-solid-state-drive/HD-24R-SA.html';
const OLDER = 'https://www.overclockers.co.uk/samsung-990-pro-2tb-solid-state-drive-hd-24r-sa.html';

const read = (html = REAL, url = PAGE) => overclockersReader.read(new JSDOM(html).window.document, new URL(url));
/** Fails if the text isn't there, so an edit can't silently do nothing. */
function edit(...changes: [from: string, to: string][]): string {
  return changes.reduce((html, [from, to]) => {
    if (!html.includes(from)) throw new Error(`Not in the page: ${from}`);
    return html.replaceAll(from, to);
  }, REAL);
}
const OFFER = '"@type": "Offer",';
const PRICE = '"price": "399.95"';
const SHOWN = '<span class="js-unit-price">£399.95</span>';
const SALES = '<span class="sales js-sales">';
const NAME = '"name": "Samsung 990 Pro 2TB';
const ids = (html: string) => {
  const r = read(html);
  return r.status === 'product' ? r.product.identifiers : r.reason;
};

describe('addresses', () => {
  const is = (path: string) => overclockersReader.isProductPage(new URL(path, PAGE));
  it('recognises both product address forms', () => {
    expect(is(PAGE)).toBe(true);
    expect(is(`${PAGE}?utm_source=x`)).toBe(true);
    expect(is(OLDER)).toBe(true);
  });
  // All but the last two are linked from the real page.
  it.each(['/pc-components/computer-storage', '/student-discount.html', '/deals-codes-offers-promotions.html', '/lp/christmas.html',
    '/creative-professional-hub/podcasting-kit-equipment.html', '/', '/search?q=ssd'])('rejects %s', (path) => {
    expect(is(path)).toBe(false);
  });
});

describe('the real page', () => {
  it('is read in full, with the maker\'s part number and not the shop\'s code', () => {
    const expected = {
      status: 'product',
      product: {
        title: 'Samsung 990 Pro 2TB M.2 2280 PCI-e 4.0 x4 NVMe 1.3c Solid State Drive',
        brand: 'SAMSUNG',
        identifiers: { gtin: '8806094215038', mpn: 'MZ-V9P2T0BW', retailerSku: 'HD-24R-SA' },
        price: { amount: 39995, currency: 'GBP' },
        deliveryCost: null,
        availability: 'in_stock',
        confidence: 'high',
      },
    };
    expect(read()).toEqual(expected);
    expect(read(REAL, OLDER)).toEqual(expected);
  });
  it('still holds what the reader has to ignore', () => {
    for (const s of ['"mpn": "HD-24R-SA"', '"shippingRate"', 'js-cashPrice', 'reCAPTCHA']) expect(REAL).toContain(s);
  });
});

describe('edited copies', () => {
  it('has no part number when only the shop\'s own code is given', () => {
    for (const to of ['>HD-24R-SA<', '>hd 24r sa<']) {
      expect(ids(edit(['>MZ-V9P2T0BW<', to]))).toEqual({ gtin: '8806094215038', retailerSku: 'HD-24R-SA' });
    }
  });
  it('leaves out codes the page disagrees with itself about', () => {
    expect(ids(edit(['"mpn": "HD-24R-SA"', '"mpn": "MZ-OTHER"']))).not.toHaveProperty('mpn');
    expect(ids(edit(['>8806094215038<', '>887276638348<']))).not.toHaveProperty('gtin');
  });

  it.each([
    ['OutOfStock', 'out_of_stock'],
    ['PreOrder', 'preorder'],
    ['Mystery', 'unknown'],
  ])('maps stock %s', (to, availability) => {
    expect(read(edit(['schema.org/InStock', `schema.org/${to}`]))).toMatchObject({ product: { availability } });
  });
  it('does not call it in stock when the wording says pre-order', () => {
    expect(read(edit(['In Stock', 'Pre Order']))).toMatchObject({ product: { availability: 'unknown' } });
  });

  it('ignores a crossed-out old price', () => {
    const old = '<del><span class="strike-through list">£449.95</span></del>';
    expect(read(edit([SALES, `${old}${SALES}`]))).toEqual(read());
  });
  it('is less sure when the buying panel shows no price', () => {
    expect(read(edit([SHOWN, '']))).toMatchObject({ product: { price: { amount: 39995 }, confidence: 'medium' } });
  });

  it.each([
    ['no product data', edit(['"@type": "Product"', '"@type": "Thing"']), 'no_product_data'],
    ['another size with a similar name', edit(['"sku": "HD-24R-SA"', '"sku": "HD-24S-SA"']), 'product_mismatch'],
    ['a refurbished condition', edit([OFFER, `${OFFER} "itemCondition": "https://schema.org/RefurbishedCondition",`]), 'product_mismatch'],
    ['an open-box name', edit([NAME, '"name": "Open Box Samsung 990 Pro 2TB']), 'product_mismatch'],
    ['a bundle in the heading', edit(['mb-0">Samsung 990', 'mb-0">Bundle Samsung 990']), 'product_mismatch'],
    ['a buying panel for another version, as after choosing one', edit(['data-pid="HD-24R-SA"', 'data-pid="HD-24S-SA"']), 'product_mismatch'],
    ['a published price that is not the one shown', edit([PRICE, '"price": "333.29"']), 'ambiguous_price'],
    ['two current prices', edit([SHOWN, `${SHOWN} - £449.95`]), 'ambiguous_price'],
    ['a "from" price', edit([SALES, `From ${SALES}`]), 'ambiguous_price'],
    ['only a lowest price', edit([OFFER, '"@type": "AggregateOffer",'], [PRICE, '"lowPrice": "399.95"']), 'ambiguous_price'],
    ['a price published without VAT', edit([OFFER, `${OFFER} "priceSpecification": {"valueAddedTaxIncluded": false},`]), 'invalid_price'],
    ['a price shown without VAT', edit(['Incl. VAT', 'Excl. VAT']), 'invalid_price'],
    ['euros', edit(['"priceCurrency": "GBP"', '"priceCurrency": "EUR"']), 'invalid_price'],
    ['no price', edit([`${PRICE},`, '']), 'invalid_price'],
  ])('refuses %s', (_n, html, reason) => {
    expect(read(html)).toEqual({ status: 'unreadable', reason });
  });

  it('accepts data without a code only when the heading names the same product', () => {
    const noCode: [string, string] = ['"sku": "HD-24R-SA",', ''];
    expect(read(edit(noCode))).toMatchObject({ status: 'product' });
    expect(read(edit(noCode, [NAME, '"name": "Corsair MP700']))).toMatchObject({ reason: 'product_mismatch' });
  });
});
