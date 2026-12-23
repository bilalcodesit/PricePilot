import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { checkAvailability, isNotPlainProduct, isUsedCondition, pageShowsPrice, priceWarning, pricesShownIn, readJsonLdProducts } from './productData';

const doc = (body: string) => new JSDOM(`<body>${body}</body>`).window.document;
const shown = (body: string) => {
  const d = doc(body);
  return pricesShownIn(d, d.body);
};
const caveats = (offers: object, over: object = {}) =>
  readJsonLdProducts(
    doc(`<script type="application/ld+json">${JSON.stringify({ '@type': 'Product', name: 'Thing', offers, ...over })}</script>`),
  )[0]?.caveats;
const offer = { '@type': 'Offer', price: '10.00', priceCurrency: 'GBP' };

describe('pricesShownIn', () => {
  it.each([
    ['split across elements', '<small>£</small>395.<small>99</small>', [39599]],
    ['with a thousands comma', '£1,299.99', [129999]],
    ['whole pounds', '£395', [39500]],
    ['at the end of a sentence', 'Now £395.99.', [39599]],
    ['twice', '<p>£5.00</p><p>£5.00</p>', [500]],
    ['two different', '<p>£5.00</p><p>£6.00</p>', [500, 600]],
    ['only in a script', '<script>"£5.00"</script>', []],
    ['with odd decimals', '£5.123', []],
  ])('reads a price %s', (_n, html, expected) => {
    expect(shown(html)).toEqual(expected);
  });
});

it('does not take part of a longer price for a match', () => {
  const price = { amount: 27900, currency: 'GBP' } as const;
  expect(pageShowsPrice(doc('£279.00'), price)).toBe(true);
  expect(pageShowsPrice(doc('£279.50'), price)).toBe(false);
  expect(pageShowsPrice(doc('£2790'), price)).toBe(false);
});

describe('caveats', () => {
  it('has none for a plain new product', () => {
    expect(caveats(offer)).toEqual([]);
    expect(caveats({ ...offer, itemCondition: 'https://schema.org/NewCondition' })).toEqual([]);
  });
  it.each([
    ['a refurbished offer', { ...offer, itemCondition: 'https://schema.org/RefurbishedCondition' }, {}, 'not_new'],
    ['a used product', offer, { itemCondition: 'UsedCondition' }, 'not_new'],
    ['a price without VAT', { ...offer, priceSpecification: { valueAddedTaxIncluded: false } }, {}, 'ex_vat'],
    ['only a lowest price', { '@type': 'AggregateOffer', lowPrice: 10, priceCurrency: 'GBP' }, {}, 'from_price'],
  ])('flags %s', (_n, offers, over, expected) => {
    expect(caveats(offers, over)).toEqual([expected]);
  });
  it('treats an unstated condition as unstated, not used', () => {
    expect(isUsedCondition(undefined)).toBe(false);
    expect(isUsedCondition('http://schema.org/DamagedCondition')).toBe(true);
  });
});

it('spots names that are not one new product', () => {
  for (const t of ['SSD Bundle', 'SSD (Refurbished)', 'SSD - Open Box', 'SSD B-Grade', 'SSD Ex-Display']) {
    expect(isNotPlainProduct(t), t).toBe(true);
  }
  expect(isNotPlainProduct('Samsung 990 PRO 2TB M.2 PCIe 4.0 NVMe SSD/Solid State Drive PC/PS5')).toBe(false);
});

describe('wording beside a product', () => {
  it.each(['Ex-Demo', 'B-Stock', 'Grade B', 'Customer Return', 'Second Hand', 'Twin Pack', 'CPU + Motherboard'])(
    'does not treat "%s" as one new product',
    (t) => expect(isNotPlainProduct(`Acme ${t}`)).toBe(true),
  );
  it.each(['Acme B550 Motherboard', 'Acme CPU Cooler', 'Acme Demon 3', 'Acme Headphones + Case'])('accepts "%s"', (t) =>
    expect(isNotPlainProduct(t)).toBe(false),
  );
  it.each(['£333.29 ex-VAT', '£333.29 excl-VAT', '£333.29 ex. VAT', 'VAT not included', '£10 + VAT'])('refuses "%s"', (t) =>
    expect(priceWarning(t)).toBe('invalid_price'),
  );
  it.each(['£399.95 inc VAT', 'Price includes VAT'])('accepts "%s"', (t) => expect(priceWarning(t)).toBeNull());
  it.each(['Coming soon', 'Awaiting stock', 'Not in stock', 'Temporarily unavailable'])('does not call "%s" in stock', (t) =>
    expect(checkAvailability('in_stock', t)).toBe('unknown'),
  );
  it('believes stock the wording agrees with', () => expect(checkAvailability('in_stock', 'In stock')).toBe('in_stock'));
});
