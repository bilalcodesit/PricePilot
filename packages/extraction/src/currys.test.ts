import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { currysReader, readerFor } from '.';

// The extension's tests cover the Currys rules in full. These check the same
// reader in the local server's conditions: jsdom, no scripting, no browser globals.
const URL_ = new URL('https://www.currys.co.uk/products/sony-wh1000xm5-wireless-headphones-black-10239123.html');
/** A hand-written stand-in, not a real Currys page. */
const STAND_IN = readFileSync(new URL('../../../extension/src/content/fixtures/currys-product.html', import.meta.url), 'utf8');

describe('Currys, read by the local server', () => {
  it('needs no browser globals', () => {
    expect(typeof document).toBe('undefined');
    const reading = currysReader.read(new JSDOM(STAND_IN).window.document, URL_);
    expect(reading).toEqual({
      status: 'product',
      product: {
        title: 'SONY WH-1000XM5 Wireless Bluetooth Noise-Cancelling Headphones - Black',
        brand: 'SONY',
        identifiers: { retailerSku: '10239123' },
        price: { amount: 27900, currency: 'GBP' },
        deliveryCost: null,
        availability: 'in_stock',
        confidence: 'high',
      },
    });
  });

  it('decodes entities in a document that has no window', () => {
    const { window } = new JSDOM(STAND_IN.replaceAll('Wireless Bluetooth', 'Wireless &amp; Bluetooth'));
    const doc = new window.DOMParser().parseFromString(window.document.documentElement.outerHTML, 'text/html');
    expect(doc.defaultView).toBeNull();
    expect(currysReader.read(doc, URL_)).toMatchObject({
      product: { title: 'SONY WH-1000XM5 Wireless & Bluetooth Noise-Cancelling Headphones - Black' },
    });
  });
});

describe('readerFor', () => {
  it('gives each shop its own reader', () => {
    for (const id of ['currys', 'scan', 'overclockers'] as const) expect(readerFor(id)?.retailer).toBe(id);
  });
  it('has none for Argos, which we have no real page from, or Amazon, which is never read', () => {
    expect(readerFor('argos')).toBeNull();
    expect(readerFor('amazon_uk')).toBeNull();
  });
});
