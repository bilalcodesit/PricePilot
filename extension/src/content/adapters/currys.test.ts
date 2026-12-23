// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { normaliseDetection } from '@pricepilot/shared';
import { adapterFor } from '.';
import FIXTURE from '../fixtures/currys-product.html?raw';

const URL_ = 'https://www.currys.co.uk/products/sony-wh1000xm5-wireless-headphones-black-10239123.html';
const currysAdapter = adapterFor(URL_)!;
const NOW = new Date('2026-12-22T10:00:00Z');
const NAME = 'SONY WH-1000XM5 Headphones - Black';

const run = (html: string, url = URL_) =>
  currysAdapter.extract(new DOMParser().parseFromString(html, 'text/html'), new URL(url), NOW);
const offer = (over: object = {}) => ({ '@type': 'Offer', price: '279.00', priceCurrency: 'GBP', availability: 'InStock', ...over });
const node = (over: object = {}) => ({ '@type': 'Product', name: NAME, sku: '10239123', offers: offer(), ...over });
const page = (data: unknown, body = `<h1>${NAME}</h1><p>£279.00</p>`) =>
  `<html><head><script type="application/ld+json">${JSON.stringify(data)}</script></head><body>${body}</body></html>`;
const price = (d: ReturnType<typeof run>) => (d.status === 'product' ? d.product.price.amount : d.reason);

describe('page recognition', () => {
  it('recognises product pages only', () => {
    expect(currysAdapter.isProductPage(new URL(URL_))).toBe(true);
    for (const p of ['/', '/search?q=sony', '/audio/headphones', '/products/', '/basket']) {
      expect(currysAdapter.isProductPage(new URL(p, URL_))).toBe(false);
    }
  });
  it('has no adapter for other sites', () => {
    expect(currysAdapter.retailer).toBe('currys');
    expect(adapterFor('https://www.currys.co.uk.evil.com/products/x-10239123.html')).toBeNull();
    expect(adapterFor('https://www.argos.co.uk/product/123')).toBeNull();
  });
});

describe('extraction', () => {
  it('reads the stand-in page, ignoring "was", add-on and related prices', () => {
    const d = run(FIXTURE, `${URL_}?utm_source=x`);
    expect(d).toEqual({
      status: 'product',
      product: {
        retailer: 'currys',
        url: URL_,
        title: 'SONY WH-1000XM5 Wireless Bluetooth Noise-Cancelling Headphones - Black',
        brand: 'SONY',
        identifiers: { retailerSku: '10239123' },
        price: { amount: 27900, currency: 'GBP' },
        availability: 'in_stock',
        confidence: 'high',
        source: 'user_observed',
        observedAt: NOW.toISOString(),
      },
    });
    expect(normaliseDetection(d)).toEqual(d);
  });

  it.each([
    ['number', 279, 27900],
    ['one decimal place', '279.9', 27990],
    ['thousands separator', '1,279.00', 127900],
  ])('reads a price given as a %s', (_n, p, expected) => {
    expect(price(run(page(node({ offers: offer({ price: p }) }))))).toBe(expected);
  });

  it('finds products inside @graph and arrays', () => {
    expect(price(run(page({ '@graph': [{ '@type': 'WebPage' }, node()] })))).toBe(27900);
    expect(price(run(page([node()])))).toBe(27900);
  });

  it('picks this page\'s product over accessories', () => {
    const other = node({ name: 'Headphone stand', sku: '10999999', offers: offer({ price: '19.99' }) });
    expect(price(run(page([other, node()])))).toBe(27900);
  });

  it('accepts a different code only when the heading names the same product', () => {
    expect(price(run(page(node({ sku: 'ABC' }))))).toBe(27900);
    expect(price(run(page(node({ sku: '10888888', name: 'BOSE QuietComfort Ultra' }))))).toBe('product_mismatch');
  });

  it('refuses another Currys code even when the names match', () => {
    expect(price(run(page(node({ sku: '10999999' }))))).toBe('product_mismatch');
  });

  it.each([
    ['a refurbished offer', node({ offers: offer({ itemCondition: 'https://schema.org/RefurbishedCondition' }) }), 'product_mismatch'],
    ['a refurbished title', node({ name: `REFURBISHED ${NAME}` }), 'product_mismatch'],
    ['a price without VAT', node({ offers: offer({ priceSpecification: { valueAddedTaxIncluded: false } }) }), 'invalid_price'],
    ['only a lowest price', node({ offers: { '@type': 'AggregateOffer', lowPrice: 279, priceCurrency: 'GBP' } }), 'ambiguous_price'],
  ])('refuses %s', (_n, data, reason) => expect(price(run(page(data)))).toBe(reason));

  it('is less confident when the page text does not show the same price', () => {
    for (const body of ['<h1>x</h1><p>£299.00</p>', '<p>£2790</p>', '<p>£279.50</p>', '<script>"£279.00"</script>']) {
      const d = run(page(node(), body));
      expect(d.status === 'product' && d.product.confidence).toBe('medium');
    }
  });

  it('falls back to Open Graph tags', () => {
    const d = run(`<head><meta property="og:title" content="${NAME}"><meta property="product:price:amount" content="279.00">
      <meta property="product:price:currency" content="GBP"></head><body><h1>${NAME}</h1></body>`);
    expect(d).toMatchObject({ status: 'product', product: { confidence: 'medium', availability: 'unknown' } });
  });

  it('decodes entities without creating markup', () => {
    const d = run(page(node({ name: 'Tom &amp; Jerry &lt;img src=x&gt; Speaker' })));
    expect(d.status === 'product' && d.product.title).toBe('Tom & Jerry <img src=x> Speaker');
  });

  it.each([
    ['nothing published', '<h1>Sony</h1><p>£279.00</p>', 'no_product_data'],
    ['broken data', '<script type="application/ld+json">{oops</script>', 'no_product_data'],
    ['two different offers', page(node({ offers: [offer(), offer({ price: '299.00' })] })), 'ambiguous_price'],
    ['a price range', page(node({ offers: { '@type': 'AggregateOffer', lowPrice: 279, highPrice: 299, priceCurrency: 'GBP' } })), 'ambiguous_price'],
    ['euros', page(node({ offers: offer({ priceCurrency: 'EUR' }) })), 'invalid_price'],
    ['no currency', page(node({ offers: offer({ priceCurrency: undefined }) })), 'invalid_price'],
    ['zero', page(node({ offers: offer({ price: 0 }) })), 'invalid_price'],
    ['no offer', page(node({ offers: undefined })), 'invalid_price'],
  ])('refuses to guess with %s', (_n, html, reason) => {
    expect(run(html)).toEqual({ status: 'unreadable', retailer: 'currys', reason });
  });

  it.each([
    ['https://schema.org/OutOfStock', 'out_of_stock'],
    ['PreOrder', 'preorder'],
    [undefined, 'unknown'],
  ])('maps availability %s', (availability, expected) => {
    expect(run(page(node({ offers: offer({ availability }) })))).toMatchObject({ product: { availability: expected } });
  });
});
