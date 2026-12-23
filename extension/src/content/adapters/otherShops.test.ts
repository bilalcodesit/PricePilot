// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  DETECTABLE_RETAILERS,
  RETAILERS,
  addToWatchlist,
  detectedProductId,
  normaliseWatchlist,
  type DetectedProduct,
  type PageDetection,
} from '@pricepilot/shared';
import { ADAPTERS, adapterFor } from '.';
import MANIFEST from '../../../manifest.json';
import { readDetectionMessage } from '../../services/messages';
import OVERCLOCKERS from '../../../../packages/extraction/src/fixtures/overclockers-product.html?raw';
import SCAN from '../../../../packages/extraction/src/fixtures/scan-product.html?raw';

const NOW = new Date('2026-12-22T10:00:00Z');
const SCAN_URL =
  'https://www.scan.co.uk/products/2tb-samsung-990-pro-m2-2280-pcie-40-x4-nvme-ssd-mlc-3d-v-nand-7450mb-s-read-6900mb-s-write-pc-ps5';
const OC_URL = 'https://www.overclockers.co.uk/samsung-990-pro-2tb-m.2-2280-pci-e-4.0-x4-nvme-1.3c-solid-state-drive/HD-24R-SA.html';

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');
const extract = (doc: Document, url: string) => adapterFor(url)!.extract(doc, new URL(url), NOW);
/** What the background worker makes of it. Copied as JSON, as Chrome does. */
const received = (detection: PageDetection, url: string) =>
  readDetectionMessage(
    JSON.parse(JSON.stringify({ type: 'pricepilot/detection', detection })),
    { id: 'me', frameId: 0, url, tab: { id: 7 } as chrome.tabs.Tab },
    'me',
  )?.detection;
function change(doc: Document, selector: string, edit: (el: Element) => void) {
  const found = doc.querySelectorAll(selector);
  if (found.length === 0) throw new Error(`Not in the page: ${selector}`);
  found.forEach(edit);
}

describe('supported shops', () => {
  it('has a reader and a site permission for each, and asks for no other access', () => {
    expect(ADAPTERS.map((a) => a.retailer)).toEqual(DETECTABLE_RETAILERS);
    expect(MANIFEST.content_scripts[0]!.matches).toEqual(DETECTABLE_RETAILERS.map((id) => `${RETAILERS[id].homepage}/*`));
    expect(MANIFEST.permissions).toEqual(['storage', 'sidePanel', 'notifications', 'alarms']);
    expect(MANIFEST).not.toHaveProperty('host_permissions');
  });
  it('ignores pages that are not products, and shops it does not read', () => {
    for (const url of ['https://www.scan.co.uk/shop/computer-hardware/all', 'https://www.overclockers.co.uk/pc-components/computer-storage']) {
      expect(adapterFor(url)!.isProductPage(new URL(url))).toBe(false);
    }
    expect(adapterFor('https://www.argos.co.uk/product/1')).toBeNull();
    expect(adapterFor('https://www.amazon.co.uk/dp/B0BX2L8PBT')).toBeNull();
  });
});

describe.each([
  { shop: 'scan', html: SCAN, url: SCAN_URL, pence: 39599, id: 'scan-ln130047', gtin: '887276638348', shown: '.product-prices .price' },
  { shop: 'overclockers', html: OVERCLOCKERS, url: OC_URL, pence: 39995, id: 'overclockers-hd-24r-sa', gtin: '8806094215038', shown: '.product-detail-cta-box .js-sales' },
])('$shop', ({ shop, html, url, pence, id, gtin, shown }) => {
  it('is read, accepted by the background worker, and can be saved', () => {
    const d = extract(parse(html), url + '?utm_source=x#top');
    expect(d).toMatchObject({
      status: 'product',
      product: {
        retailer: shop, url, price: { amount: pence, currency: 'GBP' }, identifiers: { gtin, mpn: 'MZ-V9P2T0BW' },
        availability: 'in_stock', confidence: 'high', source: 'user_observed', observedAt: NOW.toISOString(),
      },
    });
    expect(d).not.toHaveProperty('product.deliveryCost');
    expect(received(d, url)).toEqual(d);

    const { product } = d as { product: DetectedProduct };
    expect(detectedProductId(product)).toBe(id);
    const saved = addToWatchlist([], id, NOW, product);
    expect(normaliseWatchlist(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
  });

  it('is refused when it comes from another shop\'s tab', () => {
    expect(received(extract(parse(html), url), 'https://www.currys.co.uk/products/a-10239123.html')).toBeUndefined();
  });

  it('is refused while a script has changed the price shown but not the published one', () => {
    const doc = parse(html);
    change(doc, shown, (el) => (el.textContent = '£349.00'));
    const d = extract(doc, url);
    expect(d).toEqual({ status: 'unreadable', retailer: shop, reason: 'ambiguous_price' });
    expect(received(d, url)).toEqual(d);
  });

  it('is less sure until a late-loading price appears, then sure', () => {
    const doc = parse(html);
    change(doc, shown, (el) => (el.textContent = ''));
    expect(extract(doc, url)).toMatchObject({ product: { price: { amount: pence }, confidence: 'medium' } });
    change(doc, shown, (el) => (el.textContent = `£${(pence / 100).toFixed(2)}`));
    expect(extract(doc, url)).toMatchObject({ product: { confidence: 'high' } });
  });

  it('is refused when the address has moved on to another product', () => {
    const next = shop === 'scan' ? 'https://www.scan.co.uk/products/1tb-samsung-990-pro' : OC_URL.replace('HD-24R-SA', 'HD-24S-SA');
    expect(extract(parse(html), next)).toMatchObject({ status: 'unreadable', reason: 'product_mismatch' });
  });
});
