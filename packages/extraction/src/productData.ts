import type { Availability, Money, ProductIdentifiers } from '@pricepilot/shared';
import { isValidGtin, parseGbpPrice } from '@pricepilot/shared';

/**
 * Readers for the product data retailers publish in their own pages for
 * search engines (schema.org JSON-LD and Open Graph tags). Retailer-neutral:
 * deciding whether the data can be trusted is each reader's job.
 *
 * Works in Chrome and in jsdom with scripting off, so use only the Document
 * you are given: no global `document` or `NodeFilter`, and no `defaultView`.
 */
export type PriceRead = { ok: true; price: Money } | { ok: false; reason: 'ambiguous_price' | 'invalid_price' };

/** Things in an offer that mean its price isn't simply what a new one costs. */
export type Caveat =
  /** Used, refurbished or damaged. */
  | 'not_new'
  | 'ex_vat'
  /** Only a lowest price was given, so it may be for another option. */
  | 'from_price';

export interface ProductData {
  title: string;
  brand: string | null;
  sku: string | null;
  identifiers: ProductIdentifiers;
  price: PriceRead;
  availability: Availability;
  caveats: Caveat[];
}

type Node = Record<string, unknown>;
const isNode = (v: unknown): v is Node => !!v && typeof v === 'object' && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);

function hasType(n: Node, type: string): boolean {
  return list(n['@type']).some((t) => typeof t === 'string' && t.replace(/^https?:\/\/schema\.org\//, '') === type);
}

/** Collapse whitespace and decode entities such as `&amp;`, which retailers often leave in. */
export function cleanText(doc: Document, v: unknown, max = 300): string | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  let s = String(v);
  if (s.includes('&')) {
    const el = doc.createElement('textarea'); // contents are never parsed as markup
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
        const title = cleanText(doc, n.name);
        if (title) found.push(toProductData(doc, n, title));
      }
    }
  }
  return found;
}

function toProductData(doc: Document, n: Node, title: string): ProductData {
  const brand = list(n.brand)[0];
  const identifiers: ProductIdentifiers = {};
  const gtin = ['gtin13', 'gtin', 'gtin14', 'gtin12', 'gtin8'].map((k) => cleanText(doc, n[k], 20)).find((g) => g && isValidGtin(g));
  const mpn = cleanText(doc, n.mpn, 60);
  if (gtin) identifiers.gtin = gtin;
  if (mpn) identifiers.mpn = mpn;
  const offers = list(n.offers).filter(isNode);
  return {
    title,
    brand: cleanText(doc, isNode(brand) ? brand.name : brand, 80),
    sku: cleanText(doc, n.sku ?? n.productID, 60),
    identifiers,
    price: readOffers(offers),
    availability: readAvailability(offers),
    caveats: readCaveats(n, offers),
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

/** `https://schema.org/InStock` or `InStock` → in_stock */
export function toAvailability(value: unknown): Availability {
  return AVAILABILITY[String(value ?? '').split('/').pop()!.toLowerCase()] ?? 'unknown';
}

/** Is this a schema.org condition other than new? Nothing stated is not a "yes". */
export function isUsedCondition(value: unknown): boolean {
  const v = String(value ?? '').split('/').pop()!.trim();
  return v !== '' && !/^new(condition)?$/i.test(v);
}

function readCaveats(product: Node, offers: Node[]): Caveat[] {
  const specs = offers.flatMap((o) => [o, ...list(o.priceSpecification).filter(isNode)]);
  const found: Caveat[] = [];
  if ([product, ...offers].some((n) => list(n.itemCondition).some(isUsedCondition))) found.push('not_new');
  if (specs.some((s) => s.valueAddedTaxIncluded === false || s.valueAddedTaxIncluded === 'false')) found.push('ex_vat');
  if (offers.some((o) => hasType(o, 'AggregateOffer') && (o.highPrice === undefined || o.highPrice === null))) found.push('from_price');
  return found;
}

function readAvailability(offers: Node[]): Availability {
  const seen = new Set(offers.map((o) => toAvailability(o.availability)));
  return seen.size === 1 ? [...seen][0]! : 'unknown';
}

/** Fallback: Open Graph product tags. These carry no stock information we rely on. */
export function readMetaProduct(doc: Document): ProductData | null {
  const meta = (name: string) =>
    doc.querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.getAttribute('content') ?? null;
  const title = cleanText(doc, meta('og:title'));
  const amount = meta('product:price:amount') ?? meta('og:price:amount');
  if (!title || amount === null) return null;
  const price = readAmount(amount, meta('product:price:currency') ?? meta('og:price:currency'));
  return {
    title,
    brand: cleanText(doc, meta('product:brand'), 80),
    sku: null,
    identifiers: {},
    price: price ? { ok: true, price } : { ok: false, reason: 'invalid_price' },
    availability: 'unknown',
    caveats: [],
  };
}

// NodeFilter's values, written out because jsdom has no global NodeFilter.
const SHOW_TEXT = 4;
const FILTER_ACCEPT = 1;
const FILTER_REJECT = 2;

/** The text a shopper sees, without spaces or commas: prices are often split across elements (£ / 279 / .00). */
function joinedText(doc: Document, root: Element): string {
  const walker = doc.createTreeWalker(root, SHOW_TEXT, (n) =>
    n.parentElement?.closest('script, style, noscript, template') ? FILTER_REJECT : FILTER_ACCEPT,
  );
  let text = '';
  while (walker.nextNode()) text += walker.currentNode.nodeValue!.replace(/[\s,]+/g, '');
  return text;
}

/** Is this price written somewhere in the page's text? (Ignores scripts and styles.) */
export function pageShowsPrice(doc: Document, price: Money): boolean {
  if (!doc.body) return false;
  const pounds = Math.floor(price.amount / 100);
  const pence = String(price.amount % 100).padStart(2, '0');
  const amount = pence === '00' ? `${pounds}(?:\\.00(?!\\d)|(?![\\d.]))` : `${pounds}\\.${pence}(?!\\d)`;
  return new RegExp(`£${amount}`).test(joinedText(doc, doc.body));
}

/**
 * Every different price, in pence, written inside one part of the page. Point
 * it at the element holding this product's own current price, so that more
 * than one, or one that differs from the published price, means trouble.
 */
export function pricesShownIn(doc: Document, root: Element): number[] {
  const found = [...joinedText(doc, root).matchAll(/£(\d+)(?:\.(\d{2}))?(?!\d|\.\d)/g)];
  return [...new Set(found.map((m) => Number(m[1]) * 100 + Number(m[2] ?? 0)))];
}

const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1));

/** Same product name, allowing for one being a shortened version of the other. */
export function sameName(a: string, b: string): boolean {
  const [x, y] = [words(a), words(b)];
  const [small, big] = x.size <= y.size ? [x, y] : [y, x];
  return small.size >= 2 && [...small].every((w) => big.has(w));
}

/**
 * Does the name say this isn't one new product on its own? Such a page can
 * carry the normal product's part number, so its price would be compared as if it were.
 */
export function isNotPlainProduct(title: string): boolean {
  return (
    /\b(bundles?|twin[- ]?pack|refurb(ished)?|renewed|reconditioned|open(ed)?[- ]?box|[bcd][- ]?(grade|stock)|grade[- ]?[bcd]|graded|ex[- ]?(display|demo(nstration)?)|customer returns?|pre[- ]?owned|second[- ]?hand|used)\b/i.test(title) ||
    /\b(cpu|processor)\s*(\+|&|and)\s*motherboard\b|\bmotherboard\s*(\+|&|and)\s*(cpu|processor)\b/i.test(title)
  );
}

/** How the published price compares with the ones the shopper sees in `areas`: this product's own price elements. */
export function compareWithShown(doc: Document, price: Money, areas: readonly Element[]): 'same' | 'not_shown' | 'different' {
  const shown = areas.flatMap((el) => pricesShownIn(doc, el));
  if (shown.length === 0) return 'not_shown';
  return shown.every((p) => p === price.amount) ? 'same' : 'different';
}

/** Wording next to a price that means it isn't simply what the shopper pays. Null when there is none. */
export function priceWarning(text: string): 'ambiguous_price' | 'invalid_price' | null {
  if (/\b(ex|excl|excluding|exc|plus|without)[\s.-]*vat\b|\+\s*vat\b|\bvat\s+(is\s+)?(not\s+included|excluded|extra)\b/i.test(text)) return 'invalid_price';
  return /\bfrom\b/i.test(text) ? 'ambiguous_price' : null;
}

/** Published stock is only believed when the wording by the buy button doesn't contradict it. */
export function checkAvailability(published: Availability, wording: string): Availability {
  const buyable = published === 'in_stock' || published === 'limited_stock';
  return buyable && /\b(pre-?\s?order|(out of|not in|awaiting) stock|sold out|back-?\s?order|discontinued|coming soon|(temporarily|currently) unavailable)/i.test(wording) ? 'unknown' : published;
}
