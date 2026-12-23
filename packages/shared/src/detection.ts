import { MAX_PLAUSIBLE_PRICE, MIN_PLAUSIBLE_PRICE } from './money';
import { RETAILER_IDS, retailerFromUrl } from './retailers';
import type { Availability, Money, Product, ProductIdentifiers, RetailerId } from './types';

/**
 * What the extension read from the retailer page the shopper has open.
 *
 * This is always `user_observed`. It is shown on its own and is never fed into
 * a sample comparison, so a real price is never measured against a made-up one.
 */
export interface DetectedProduct {
  retailer: RetailerId;
  /** Page address without query string or fragment (those can hold tracking ids). */
  url: string;
  title: string;
  brand: string | null;
  identifiers: ProductIdentifiers;
  price: Money;
  availability: Availability;
  /**
   * high:   the published product data and the text on the page show the same price
   * medium: only one of them could be read
   */
  confidence: 'high' | 'medium';
  source: 'user_observed';
  observedAt: string;
}

export type UnreadableReason =
  /** The page has no product data we recognise. */
  | 'no_product_data'
  /** Product data exists but describes a different product (e.g. mid page change). */
  | 'product_mismatch'
  /** Several different prices, and no safe way to choose. */
  | 'ambiguous_price'
  /** Price missing, malformed, or not in pounds. */
  | 'invalid_price';

export type PageDetection =
  | { status: 'product'; product: DetectedProduct }
  | { status: 'unreadable'; retailer: RetailerId; reason: UnreadableReason };

/** Retailers whose product pages the extension can read today. */
export const DETECTABLE_RETAILERS: readonly RetailerId[] = ['currys', 'scan', 'overclockers'];

const REASONS: readonly string[] = ['no_product_data', 'product_mismatch', 'ambiguous_price', 'invalid_price'];
const AVAILABILITIES: readonly string[] = ['in_stock', 'limited_stock', 'out_of_stock', 'preorder', 'unknown'];

/** Valid GTIN-8/12/13/14, including the check digit. */
export function isValidGtin(value: string): boolean {
  if (!/^(\d{8}|\d{12,14})$/.test(value)) return false;
  const digits = [...value].map(Number).reverse();
  const sum = digits.reduce((acc, d, i) => (i === 0 ? acc : acc + d * (i % 2 === 1 ? 3 : 1)), 0);
  return (10 - (sum % 10)) % 10 === digits[0];
}

/** Drop the query string and fragment from a page address. */
export function canonicalPageUrl(raw: string): string {
  const u = new URL(raw);
  return `${u.origin}${u.pathname}`;
}

function text(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t && t.length <= max ? t : null;
}

/**
 * Validate a detection that crossed a trust boundary (a message from a web
 * page's content script, or stored data). Returns null unless every field is
 * well-formed. Rebuilds the object, so unexpected extra fields are dropped.
 */
export function normaliseDetection(raw: unknown): PageDetection | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;

  if (r.status === 'unreadable') {
    if (!RETAILER_IDS.includes(r.retailer as RetailerId) || !REASONS.includes(r.reason as string)) return null;
    return { status: 'unreadable', retailer: r.retailer as RetailerId, reason: r.reason as UnreadableReason };
  }
  if (r.status !== 'product' || !r.product || typeof r.product !== 'object') return null;

  const p = r.product as Record<string, unknown>;
  const url = text(p.url, 2048);
  const title = text(p.title, 300);
  const price = p.price as Partial<Money> | null | undefined;
  if (!url || !title || !price || typeof price !== 'object') return null;
  if (!url.startsWith('https://') || retailerFromUrl(url)?.id !== p.retailer) return null;
  if (price.currency !== 'GBP' || !Number.isSafeInteger(price.amount)) return null;
  if (price.amount! < MIN_PLAUSIBLE_PRICE || price.amount! > MAX_PLAUSIBLE_PRICE) return null;
  if (!AVAILABILITIES.includes(p.availability as string)) return null;
  if (p.confidence !== 'high' && p.confidence !== 'medium') return null;
  if (typeof p.observedAt !== 'string' || Number.isNaN(Date.parse(p.observedAt))) return null;

  const ids = (p.identifiers && typeof p.identifiers === 'object' ? p.identifiers : {}) as Record<string, unknown>;
  const identifiers: ProductIdentifiers = {};
  const gtin = text(ids.gtin, 14);
  const mpn = text(ids.mpn, 60);
  const sku = text(ids.retailerSku, 60);
  if (gtin && isValidGtin(gtin)) identifiers.gtin = gtin;
  if (mpn) identifiers.mpn = mpn;
  if (sku) identifiers.retailerSku = sku;

  return {
    status: 'product',
    product: {
      retailer: p.retailer as RetailerId,
      url: canonicalPageUrl(url),
      title,
      brand: text(p.brand, 80),
      identifiers,
      price: { amount: price.amount!, currency: 'GBP' },
      availability: p.availability as Availability,
      confidence: p.confidence,
      source: 'user_observed',
      observedAt: p.observedAt,
    },
  };
}

// ── Matching a detected product to a known one ─────────────────────────────

const COLOURS = ['black', 'white', 'silver', 'blue', 'grey', 'gray', 'red', 'green', 'pink', 'gold', 'beige', 'purple', 'orange'];
/** Listings that mention a model but aren't that model, brand new. */
const NOT_THE_PRODUCT = /\b(bundle|refurbished|renewed|open[- ]box|compatible|replacement|case for|cover for)\b/i;

const compact = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');

const coloursIn = (s: string) =>
  COLOURS.filter((c) => new RegExp(`\\b${c}\\b`, 'i').test(s))
    .map((c) => (c === 'gray' ? 'grey' : c))
    .join();

/** Does the title contain the model as whole words, ignoring punctuation? */
function mentionsModel(title: string, model: string): boolean {
  const target = compact(model);
  if (target.length < 5) return false;
  const words = title.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  return words.some((_, start) => {
    let joined = '';
    for (let i = start; i < words.length && joined.length < target.length; i++) joined += words[i];
    return joined === target;
  });
}

/**
 * Find the known product that is exactly the detected one, or null.
 * Deliberately cautious: a missed match is better than the wrong variant.
 * Full cross-retailer matching with confidence scores arrives in Milestone 5.
 */
export function findExactProduct(detected: DetectedProduct, products: readonly Product[]): Product | null {
  if (NOT_THE_PRODUCT.test(detected.title)) return null;
  const { gtin, mpn } = detected.identifiers;

  const byId = products.find(
    (p) =>
      (!!gtin && p.identifiers.gtin === gtin) ||
      (!!mpn && !!p.identifiers.mpn && compact(p.identifiers.mpn) === compact(mpn)),
  );
  if (byId) return byId;

  const matches = products.filter((p) => {
    const brand = compact(p.brand);
    const sameBrand = detected.brand ? compact(detected.brand) === brand : compact(detected.title).startsWith(brand);
    return (
      sameBrand &&
      !!p.modelNumber &&
      mentionsModel(detected.title, p.modelNumber) &&
      coloursIn(detected.title) === coloursIn(p.name)
    );
  });
  return matches.length === 1 ? matches[0]! : null;
}
