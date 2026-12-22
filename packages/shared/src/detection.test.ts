import { describe, expect, it } from 'vitest';
import { listDemoProducts } from './demo';
import { findExactProduct, isValidGtin, normaliseDetection, type DetectedProduct } from './detection';

const product = (over: Partial<DetectedProduct> = {}): DetectedProduct => ({
  retailer: 'currys',
  url: 'https://www.currys.co.uk/products/sony-wh1000xm5-10239123.html',
  title: 'SONY WH-1000XM5 Wireless Bluetooth Noise-Cancelling Headphones - Black',
  brand: 'SONY',
  identifiers: {},
  price: { amount: 27900, currency: 'GBP' },
  availability: 'in_stock',
  confidence: 'high',
  source: 'user_observed',
  observedAt: '2026-12-22T10:00:00.000Z',
  ...over,
});
const wrap = (over: Record<string, unknown> = {}) => ({ status: 'product', product: { ...product(), ...over } });

describe('isValidGtin', () => {
  it('checks length and check digit', () => {
    expect(isValidGtin('4006381333931')).toBe(true);
    expect(isValidGtin('96385074')).toBe(true);
    expect(isValidGtin('036000291452')).toBe(true);
    expect(isValidGtin('4006381333932')).toBe(false);
    expect(isValidGtin('123')).toBe(false);
  });
});

describe('normaliseDetection', () => {
  it('accepts a valid detection and strips tracking and unknown fields', () => {
    const d = normaliseDetection(wrap({ url: `${product().url}?gclid=abc#top`, evil: '<script>' }));
    expect(d).toEqual({ status: 'product', product: product() });
  });

  it.each([
    ['look-alike domain', { url: 'https://www.currys.co.uk.evil.com/products/x-10239123.html' }],
    ['retailer that does not match the address', { retailer: 'argos' }],
    ['http address', { url: 'http://www.currys.co.uk/products/x-10239123.html' }],
    ['script address', { url: 'javascript:alert(1)' }],
    ['negative price', { price: { amount: -1, currency: 'GBP' } }],
    ['fractional pence', { price: { amount: 10.5, currency: 'GBP' } }],
    ['absurd price', { price: { amount: 99_999_999, currency: 'GBP' } }],
    ['foreign currency', { price: { amount: 100, currency: 'EUR' } }],
    ['missing price', { price: null }],
    ['empty title', { title: '  ' }],
    ['oversized title', { title: 'x'.repeat(301) }],
    ['unknown availability', { availability: 'loads' }],
    ['bad date', { observedAt: 'yesterday' }],
  ])('rejects %s', (_name, over) => {
    expect(normaliseDetection(wrap(over))).toBeNull();
  });

  it('rejects non-objects and unknown reasons', () => {
    for (const bad of [null, undefined, 'x', 1, {}, { status: 'unreadable', retailer: 'currys', reason: 'nope' }]) {
      expect(normaliseDetection(bad)).toBeNull();
    }
  });

  it('drops an invalid barcode but keeps the product', () => {
    const d = normaliseDetection(wrap({ identifiers: { gtin: '4006381333932', mpn: 'WH1000XM5B' } }));
    expect(d?.status === 'product' && d.product.identifiers).toEqual({ mpn: 'WH1000XM5B' });
  });
});

describe('findExactProduct', () => {
  const products = listDemoProducts();
  const match = (over: Partial<DetectedProduct>) => findExactProduct(product(over), products)?.id ?? null;

  it('matches on model, brand and colour regardless of punctuation', () => {
    expect(match({})).toBe('sony-wh-1000xm5-black');
    expect(match({ title: 'SONY WH1000XM5 Headphones - Black' })).toBe('sony-wh-1000xm5-black');
  });
  it('matches on manufacturer part number', () => {
    expect(match({ title: 'Processor', brand: null, identifiers: { mpn: '100-100000910wof' } })).toBe('amd-ryzen-7-7800x3d');
  });
  it.each([
    ['a different colour', 'SONY WH-1000XM5 Headphones - Silver'],
    ['an unstated colour', 'SONY WH-1000XM5 Headphones'],
    ['the previous model', 'SONY WH-1000XM4 Headphones - Black'],
    ['a longer model number', 'SONY WH-1000XM5S Headphones - Black'],
    ['a bundle', 'SONY WH-1000XM5 Headphones & Stand Bundle - Black'],
    ['a refurbished unit', 'Refurbished SONY WH-1000XM5 Headphones - Black'],
  ])('does not match %s', (_n, title) => expect(match({ title })).toBeNull());
  it('does not match another brand', () => expect(match({ brand: 'JVC' })).toBeNull());
});
