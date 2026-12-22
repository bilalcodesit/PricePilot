import type { Availability, Money, ProductIdentifiers } from '@pricepilot/shared';
import { isValidGtin, parseGbpPrice } from '@pricepilot/shared';

/**
 * Readers for the product data retailers publish in their own pages for
 * search engines (schema.org JSON-LD and Open Graph tags). Retailer-neutral:
 * deciding whether the data can be trusted is each adapter's job.
 */
export type PriceRead = { ok: true; price: Money } | { ok: false; reason: 'ambiguous_price' | 'invalid_price' };

export interface ProductData {
  title: string;
  brand: string | null;
  sku: string | null;
  identifiers: ProductIdentifiers;
  price: PriceRead;
  availability: Availability;
}

type Node = Record<string, unknown>;
const isNode = (v: unknown): v is Node => !!v && typeof v === 'object' && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);

function hasType(n: Node, type: string): boolean {
  return list(n['@type']).some((t) => typeof t === 'string' && t.replace(/^https?:\/\/schema\.org\//, '') === type);
}

/** Collapse whitespace and decode entities such as `&amp;`, which retailers often leave in. */
export function cleanText(v: unknown, max = 300): string | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  let s = String(v);
  if (s.includes('&')) {
    const el = document.createElement('textarea'); // contents are never parsed as markup
    el.innerHTML = s;
    s = el.value;
  }
  s = s.replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
}

/** Every schema.org Product in the page. Broken blocks are skipped. */
export function readJsonLdProducts(doc: Document): ProductData[] {
  const found: ProductData[] = [];
  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    let data: unknown;
    try {
      data = JSON.parse(script.textContent ?? '');
    } catch {
      continue;
    }
    for (const top of list(data)) {
      for (const n of isNode(top) ? [top, ...list(top['@graph']), ...list(top.mainEntity)] : []) {
        if (!isNode(n) || !hasType(n, 'Product')) continue;
        const title = cleanText(n.name);
        if (title) found.push(toProductData(n, title));
      }
    }
  }
  return found;
}

function toProductData(n: Node, title: string): ProductData {
  const brand = list(n.brand)[0];
  const identifiers: ProductIdentifiers = {};
  const gtin = ['gtin13', 'gtin', 'gtin14', 'gtin12', 'gtin8'].map((k) => cleanText(n[k], 20)).find((g) => g && isValidGtin(g));
  const mpn = cleanText(n.mpn, 60);
  if (gtin) identifiers.gtin = gtin;
  if (mpn) identifiers.mpn = mpn;
  const offers = list(n.offers).filter(isNode);
  return {
    title,
    brand: cleanText(isNode(brand) ? brand.name : brand, 80),
    sku: cleanText(n.sku ?? n.productID, 60),
    identifiers,
    price: readOffers(offers),
    availability: readAvailability(offers),
  };
}

/** Machine-readable amounts may be 299, "299", "299.9" or "299.99". */
export function readAmount(value: unknown, currency: unknown): Money | null {
  if (typeof currency !== 'string' || currency.trim().toUpperCase() !== 'GBP') return null;
  if (typeof value === 'string' && /^\d+(\.\d{1,2})?$/.test(value.trim())) value = Number(value);
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const r = parseGbpPrice(value);
  return r.ok ? r.value : null;
}

function readOffers(offers: Node[]): PriceRead {
  const prices: Money[] = [];
  for (const o of offers) {
    const amounts = hasType(o, 'AggregateOffer') ? [o.lowPrice, o.highPrice ?? o.lowPrice] : [o.price];
    for (const a of amounts) {
      const m = readAmount(a, o.priceCurrency);
      if (!m) return { ok: false, reason: 'invalid_price' };
      prices.push(m);
    }
  }
  if (prices.length === 0) return { ok: false, reason: 'invalid_price' };
  if (new Set(prices.map((p) => p.amount)).size > 1) return { ok: false, reason: 'ambiguous_price' };
  return { ok: true, price: prices[0]! };
}

const AVAILABILITY: Record<string, Availability> = {
  instock: 'in_stock',
  onlineonly: 'in_stock',
  limitedavailability: 'limited_stock',
  outofstock: 'out_of_stock',
  soldout: 'out_of_stock',
  discontinued: 'out_of_stock',
  preorder: 'preorder',
  presale: 'preorder',
};

function readAvailability(offers: Node[]): Availability {
  const seen = new Set(
    offers.map((o) => AVAILABILITY[String(o.availability ?? '').split('/').pop()!.toLowerCase()] ?? 'unknown'),
  );
  return seen.size === 1 ? [...seen][0]! : 'unknown';
}

/** Fallback: Open Graph product tags. These carry no stock information we rely on. */
export function readMetaProduct(doc: Document): ProductData | null {
  const meta = (name: string) =>
    doc.querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.getAttribute('content') ?? null;
  const title = cleanText(meta('og:title'));
  const amount = meta('product:price:amount') ?? meta('og:price:amount');
  if (!title || amount === null) return null;
  const price = readAmount(amount, meta('product:price:currency') ?? meta('og:price:currency'));
  return {
    title,
    brand: cleanText(meta('product:brand'), 80),
    sku: null,
    identifiers: {},
    price: price ? { ok: true, price } : { ok: false, reason: 'invalid_price' },
    availability: 'unknown',
  };
}

/** Is this price written somewhere in the page's text? (Ignores scripts and styles.) */
export function pageShowsPrice(doc: Document, price: Money): boolean {
  if (!doc.body) return false;
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT, (n) =>
    n.parentElement?.closest('script, style, noscript, template') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  );
  let body = '';
  // Prices are often split across elements (£ / 279 / .00), so join without spaces.
  while (walker.nextNode()) body += walker.currentNode.nodeValue!.replace(/[\s,]+/g, '');
  const pounds = Math.floor(price.amount / 100);
  const pence = String(price.amount % 100).padStart(2, '0');
  const amount = pence === '00' ? `${pounds}(?:\\.00(?!\\d)|(?![\\d.]))` : `${pounds}\\.${pence}(?!\\d)`;
  return new RegExp(`£${amount}`).test(body);
}
