import {
  MAX_PLAUSIBLE_PRICE,
  MIN_PLAUSIBLE_PRICE,
  SCRAPED_RETAILERS,
  retailerFromUrl,
} from '@pricepilot/shared';
import type { PriceObservation, ProductIdentifiers, RetailerId, TrackedListing, TrackedProduct } from '@pricepilot/shared';
import type { JsonFile } from '../../storage/jsonFile';

/** A listing, plus what only the server needs to know about it. */
export interface StoredListing extends TrackedListing {
  /** Where the owner's address leads after redirects, so the same page can't be added under both. */
  pageUrl: string | null;
  /**
   * Every identifier this page has shown for its current product. Kept apart from
   * `latest`, because one reading may lack an identifier that an earlier one had.
   */
  knownAs: ProductIdentifiers;
}
export interface StoredProduct extends TrackedProduct {
  listings: StoredListing[];
}
export interface TrackingState {
  version: 1;
  /** Whether each page is checked once a day while the server is running. */
  dailyChecks: boolean;
  products: StoredProduct[];
  observations: PriceObservation[];
}

/** The shop, if this is a plain https address at one we read. Never Amazon. */
export function shopFor(url: string): RetailerId | null {
  if (url.length > 2048) return null;
  const id = retailerFromUrl(url)?.id;
  if (!id || !SCRAPED_RETAILERS.includes(id)) return null;
  const u = new URL(url);
  return u.protocol === 'https:' && !u.port && !u.username && !u.password ? id : null;
}

// ── Checking what was stored ───────────────────────────────────────────────

type Fields = Record<string, unknown>;
const isObject = (v: unknown): v is Fields => !!v && typeof v === 'object' && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const isTime = (v: unknown) => typeof v === 'string' && !Number.isNaN(Date.parse(v));
const isPounds = (v: unknown, min: number) =>
  isObject(v) &&
  v.currency === 'GBP' &&
  Number.isSafeInteger(v.amount) &&
  (v.amount as number) >= min &&
  (v.amount as number) <= MAX_PLAUSIBLE_PRICE;
const isAvailability = (v: unknown) =>
  ['in_stock', 'limited_stock', 'out_of_stock', 'preorder', 'unknown'].includes(v as string);
const isIdentifiers = (v: unknown) => isObject(v) && Object.values(v).every((id) => typeof id === 'string');

export function isValidReading(v: unknown): boolean {
  return (
    isObject(v) &&
    v.source === 'scraped' &&
    isText(v.title) &&
    (v.brand === null || isText(v.brand)) &&
    isIdentifiers(v.identifiers) &&
    isPounds(v.price, MIN_PLAUSIBLE_PRICE) &&
    (v.deliveryCost === null || isPounds(v.deliveryCost, 0)) &&
    isAvailability(v.availability) &&
    (v.confidence === 'high' || v.confidence === 'medium') &&
    isTime(v.checkedAt)
  );
}

const isProblem = (v: unknown) =>
  isObject(v) &&
  (v.kind === 'blocked'
    ? isTime(v.until)
    : (v.kind === 'unreadable' || v.kind === 'failed') && isText(v.reason) && isTime(v.at));

const isListing = (v: unknown) =>
  isObject(v) &&
  isText(v.id) &&
  isText(v.url) &&
  shopFor(v.url) !== null &&
  shopFor(v.url) === v.retailer &&
  isTime(v.addedAt) &&
  (v.latest === null || isValidReading(v.latest)) &&
  (v.problem === null || isProblem(v.problem)) &&
  (v.pageUrl === null || (isText(v.pageUrl) && shopFor(v.pageUrl) === v.retailer)) &&
  isIdentifiers(v.knownAs);

const isTarget = (v: unknown) =>
  isObject(v) &&
  isPounds({ amount: v.amount, currency: 'GBP' }, MIN_PLAUSIBLE_PRICE) &&
  isTime(v.setAt) &&
  (v.reachedAt === null || isTime(v.reachedAt));

const isProduct = (v: unknown) =>
  isObject(v) &&
  isText(v.id) &&
  isTime(v.addedAt) &&
  (v.target === null || isTarget(v.target)) &&
  Array.isArray(v.listings) &&
  v.listings.length > 0 &&
  v.listings.every(isListing);

const isObservation = (v: unknown) =>
  isObject(v) &&
  isText(v.id) &&
  isText(v.listingId) &&
  v.source === 'scraped' &&
  isPounds(v.price, MIN_PLAUSIBLE_PRICE) &&
  isAvailability(v.availability) &&
  isTime(v.observedAt);

function isState(v: unknown): v is TrackingState {
  if (!isObject(v) || v.version !== 1 || typeof v.dailyChecks !== 'boolean') return false;
  if (!Array.isArray(v.products) || !Array.isArray(v.observations)) return false;
  if (!v.products.every(isProduct) || !v.observations.every(isObservation)) return false;
  const { products, observations } = v as unknown as TrackingState;
  const productIds = products.map((p) => p.id);
  const listingIds = products.flatMap((p) => p.listings.map((l) => l.id));
  const known = new Set(listingIds);
  return (
    new Set(productIds).size === productIds.length &&
    known.size === listingIds.length &&
    observations.every((o) => known.has(o.listingId))
  );
}

/** Files saved before targets and daily checks existed lack both. Only a missing field is filled in: a wrong one is damage. */
function withNewerFields(v: unknown): unknown {
  if (!isObject(v)) return v;
  const { dailyChecks = true, products } = v;
  return {
    ...v,
    dailyChecks,
    products: Array.isArray(products)
      ? products.map((p: unknown) => (isObject(p) && p.target === undefined ? { ...p, target: null } : p))
      : products,
  };
}

/** Empty only when there's no file yet. Throws if it's damaged: saved prices are never silently thrown away. */
export async function loadState(file: JsonFile): Promise<TrackingState> {
  const saved = await file.read();
  if (saved === undefined) return { version: 1, dailyChecks: true, products: [], observations: [] };
  const raw = withNewerFields(saved);
  if (!isState(raw)) throw new Error(`${file.path} is damaged and can't be read. Move it aside to start afresh.`);
  return raw;
}
