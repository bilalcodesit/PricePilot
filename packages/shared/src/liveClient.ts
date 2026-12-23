import { isValidGtin, type UnreadableReason } from './detection';
import type { HistoryPoint } from './history';
import {
  LIVE_API_HEADER,
  LIVE_API_URL,
  LiveError,
  MAX_LISTINGS_PER_PRODUCT,
  MAX_TRACKED_PRODUCTS,
  SCRAPED_RETAILERS,
  type FetchFailure,
  type ListingMatch,
  type ListingProblem,
  type LiveClient,
  type LiveErrorCode,
  type LiveListingView,
  type LiveProductView,
  type LiveStatus,
  type LiveTarget,
} from './live';
import { MAX_PLAUSIBLE_PRICE, MIN_PLAUSIBLE_PRICE } from './money';
import { isBuyable, type OfferView } from './offers';
import { getProduct, type ProductResult } from './productSource';
import { RETAILERS, retailerFromUrl } from './retailers';
import type { Availability, DataMode, Money, ProductIdentifiers, RetailerId } from './types';

/** Ids the server makes. Checked before one is put into a request path. */
export const LIVE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
export const MAX_LIVE_URL_LENGTH = 2048;

/** Ten years of daily prices. More than that is a fault, not history. */
const MAX_HISTORY_POINTS = 3660;
const DEFAULT_TIMEOUT_MS = 10_000;

// ── Checking what the server sends ─────────────────────────────────────────

// Written as records so that adding a value to a type without adding it here won't compile.
const AVAILABILITIES: Record<Availability, true> = {
  in_stock: true,
  limited_stock: true,
  out_of_stock: true,
  preorder: true,
  unknown: true,
};
const CONFIDENCES: Record<'high' | 'medium', true> = { high: true, medium: true };
const MATCHES: Record<ListingMatch, true> = {
  reference: true,
  gtin: true,
  mpn: true,
  unconfirmed: true,
  unknown: true,
};
const UNREADABLE_REASONS: Record<UnreadableReason, true> = {
  no_product_data: true,
  product_mismatch: true,
  ambiguous_price: true,
  invalid_price: true,
};
const FETCH_FAILURES: Record<FetchFailure, true> = {
  unsupported_url: true,
  robots_disallowed: true,
  robots_unreadable: true,
  bad_redirect: true,
  not_found: true,
  not_html: true,
  too_large: true,
  timeout: true,
  server_error: true,
  network_error: true,
  storage_error: true,
};
/** `not_running` is missing on purpose: a server that answers is running. */
const SERVER_ERROR_CODES: Record<Exclude<LiveErrorCode, 'not_running'>, true> = {
  invalid_request: true,
  unsupported_url: true,
  already_added: true,
  limit_reached: true,
  not_found: true,
  forbidden: true,
  server_error: true,
};

type Raw = Record<string, unknown>;

const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const isOneOf = <T extends string>(v: unknown, known: Record<T, true>): v is T =>
  typeof v === 'string' && Object.hasOwn(known, v);
const isId = (v: unknown): v is string => typeof v === 'string' && LIVE_ID_PATTERN.test(v);
const isText = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.trim() !== '' && v.length <= max;
const isTextOrNull = (v: unknown, max: number): v is string | null => v === null || isText(v, max);
const isShop = (v: unknown): v is RetailerId => SCRAPED_RETAILERS.includes(v as RetailerId);

/** Exactly what toISOString makes. Writing it back out catches dates like 30 February. */
function isTimestamp(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)) return false;
  const t = Date.parse(v);
  return !Number.isNaN(t) && new Date(t).toISOString() === v;
}
const isDate = (v: unknown): v is string => typeof v === 'string' && isTimestamp(`${v}T00:00:00.000Z`);

/** These become links on screen, so each must lead to the shop it claims to. */
function isShopUrl(v: unknown, retailer: RetailerId): v is string {
  if (typeof v !== 'string' || v.length > MAX_LIVE_URL_LENGTH || !v.startsWith('https://')) return false;
  if (retailerFromUrl(v)?.id !== retailer) return false;
  const { username, password } = new URL(v);
  return !username && !password;
}

function money(v: unknown, min: number): Money | null {
  if (!isObject(v) || v.currency !== 'GBP' || !Number.isSafeInteger(v.amount)) return null;
  const amount = v.amount as number;
  return amount >= min && amount <= MAX_PLAUSIBLE_PRICE ? { amount, currency: 'GBP' } : null;
}
const price = (v: unknown) => money(v, MIN_PLAUSIBLE_PRICE);
/** Null is a real answer here (unknown, never free), so `undefined` means the value is wrong. */
const delivery = (v: unknown): Money | null | undefined => (v === null ? null : (money(v, 0) ?? undefined));

/** Rebuild every item. Null if this isn't a list, is the wrong length, or any item is wrong. */
function list<T>(v: unknown, min: number, max: number, item: (raw: unknown) => T | null): T[] | null {
  if (!Array.isArray(v) || v.length < min || v.length > max) return null;
  const out: T[] = [];
  for (const raw of v) {
    const good = item(raw);
    if (good === null) return null;
    out.push(good);
  }
  return out;
}
const allDifferent = (values: readonly string[]) => new Set(values).size === values.length;

function normaliseIdentifiers(raw: unknown): ProductIdentifiers | null {
  if (!isObject(raw)) return null;
  const { gtin, mpn, retailerSku } = raw;
  const out: ProductIdentifiers = {};
  if (gtin !== undefined) {
    if (typeof gtin !== 'string' || !isValidGtin(gtin)) return null;
    out.gtin = gtin;
  }
  if (mpn !== undefined) {
    if (!isText(mpn, 60)) return null;
    out.mpn = mpn;
  }
  if (retailerSku !== undefined) {
    if (!isText(retailerSku, 60)) return null;
    out.retailerSku = retailerSku;
  }
  return out;
}

function normaliseLatest(raw: unknown): NonNullable<LiveListingView['latest']> | null {
  if (!isObject(raw)) return null;
  const { title, brand, availability, confidence, source, checkedAt } = raw;
  const identifiers = normaliseIdentifiers(raw.identifiers);
  const itemPrice = price(raw.price);
  const deliveryCost = delivery(raw.deliveryCost);
  if (!identifiers || !itemPrice || deliveryCost === undefined) return null;
  if (!isText(title, 300) || !isTextOrNull(brand, 80)) return null;
  if (!isOneOf(availability, AVAILABILITIES) || !isOneOf(confidence, CONFIDENCES)) return null;
  if (source !== 'scraped' || !isTimestamp(checkedAt)) return null;
  return { title, brand, identifiers, price: itemPrice, deliveryCost, availability, confidence, source, checkedAt };
}

function normaliseProblem(raw: unknown): ListingProblem | null {
  if (!isObject(raw)) return null;
  const { kind, reason, at, until } = raw;
  if (kind === 'blocked') return isTimestamp(until) ? { kind, until } : null;
  if (!isTimestamp(at)) return null;
  if (kind === 'unreadable') return isOneOf(reason, UNREADABLE_REASONS) ? { kind, reason, at } : null;
  if (kind === 'failed') return isOneOf(reason, FETCH_FAILURES) ? { kind, reason, at } : null;
  return null;
}

function normaliseListing(raw: unknown): LiveListingView | null {
  if (!isObject(raw)) return null;
  const { id, retailer, url, addedAt, match, stale, checking } = raw;
  if (!isId(id) || !isShop(retailer) || !isShopUrl(url, retailer) || !isTimestamp(addedAt)) return null;
  if (!isOneOf(match, MATCHES) || typeof stale !== 'boolean' || typeof checking !== 'boolean') return null;
  const latest = raw.latest === null ? null : normaliseLatest(raw.latest);
  const problem = raw.problem === null ? null : normaliseProblem(raw.problem);
  // Null is only fine when the server said null, not when what it sent was wrong.
  if ((latest === null) !== (raw.latest === null) || (problem === null) !== (raw.problem === null)) return null;
  const pageUrl = raw.pageUrl ?? null;
  if (pageUrl !== null && !isShopUrl(pageUrl, retailer)) return null;
  return { id, retailer, url, ...(pageUrl !== null && { pageUrl }), addedAt, latest, problem, match, stale, checking };
}

/**
 * A ranked offer must agree with the listing it came from (they share an id),
 * and that listing must be one we're allowed to rank.
 */
function normaliseOffer(
  raw: unknown,
  productId: string,
  listings: readonly LiveListingView[],
  beforeDelivery: boolean,
): OfferView | null {
  if (!isObject(raw)) return null;
  const { id, retailer, url, availability, source, lastVerifiedAt, isCheapest } = raw;
  const listing = listings.find((l) => l.id === id);
  if (!listing?.latest || listing.stale || listing.match === 'unconfirmed' || listing.match === 'unknown') return null;
  if (raw.productId !== productId || retailer !== listing.retailer || !isShopUrl(url, listing.retailer)) return null;
  if (source !== 'scraped' || !isTimestamp(lastVerifiedAt) || typeof isCheapest !== 'boolean') return null;
  if (availability !== listing.latest.availability) return null;
  // Something you can't buy is never the cheapest.
  if (isCheapest && !isBuyable(listing.latest.availability)) return null;

  const itemPrice = price(raw.price);
  const deliveryCost = delivery(raw.deliveryCost);
  if (!itemPrice || itemPrice.amount !== listing.latest.price.amount || deliveryCost === undefined) return null;
  // Delivery may be left out of a ranking, but never made up.
  if (deliveryCost && deliveryCost.amount !== listing.latest.deliveryCost?.amount) return null;

  let total: Money | null = null;
  if (raw.total !== null) {
    if (!deliveryCost || !isObject(raw.total) || raw.total.currency !== 'GBP') return null;
    if (raw.total.amount !== itemPrice.amount + deliveryCost.amount) return null;
    total = { amount: itemPrice.amount + deliveryCost.amount, currency: 'GBP' };
  }
  // Every offer has to be ranked on the same thing, or the order means nothing.
  const comparableAmount = beforeDelivery ? itemPrice.amount : total?.amount;
  if (comparableAmount === undefined || raw.comparableAmount !== comparableAmount) return null;

  return {
    id: listing.id,
    productId,
    retailer: listing.retailer,
    url,
    price: itemPrice,
    deliveryCost,
    availability: listing.latest.availability,
    source,
    lastVerifiedAt,
    retailerName: RETAILERS[listing.retailer].name,
    total,
    comparableAmount,
    isCheapest,
  };
}

function normaliseTarget(raw: unknown): LiveTarget | null {
  if (!isObject(raw)) return null;
  const { setAt, reachedAt } = raw;
  const amount = price({ amount: raw.amount, currency: 'GBP' })?.amount;
  if (amount === undefined || !isTimestamp(setAt) || (reachedAt !== null && !isTimestamp(reachedAt))) return null;
  return { amount, setAt, reachedAt };
}

function normaliseHistoryPoint(raw: unknown): HistoryPoint | null {
  if (!isObject(raw) || !isDate(raw.date) || !Number.isSafeInteger(raw.price)) return null;
  const pence = raw.price as number;
  return pence > 0 ? { date: raw.date, price: pence } : null;
}

/**
 * Check a product from the local server. Null unless every field is right.
 * Rebuilds the object, so unexpected extra fields are dropped.
 */
export function normaliseLiveProduct(raw: unknown): LiveProductView | null {
  if (!isObject(raw)) return null;
  const { id, name, brand, addedAt, beforeDelivery } = raw;
  if (!isId(id) || !isTextOrNull(name, 300) || !isTextOrNull(brand, 80) || !isTimestamp(addedAt)) return null;
  if (typeof beforeDelivery !== 'boolean') return null;

  const listings = list(raw.listings, 1, MAX_LISTINGS_PER_PRODUCT, normaliseListing);
  if (!listings || !allDifferent(listings.map((l) => l.id))) return null;

  const ranked = list(raw.ranked, 0, listings.length, (o) => normaliseOffer(o, id, listings, beforeDelivery));
  if (!ranked || !allDifferent(ranked.map((o) => o.id))) return null;
  if (ranked.filter((o) => o.isCheapest).length > 1) return null;

  const target = raw.target === null ? null : normaliseTarget(raw.target);
  if (target === null && raw.target !== null) return null;

  const history = list(raw.history, 0, MAX_HISTORY_POINTS, normaliseHistoryPoint);
  if (!history) return null;

  return { id, name, brand, addedAt, target, listings, ranked, beforeDelivery, history };
}

export function normaliseLiveStatus(raw: unknown): LiveStatus | null {
  if (!isObject(raw) || raw.ok !== true || typeof raw.dailyChecks !== 'boolean') return null;
  const shops = list(raw.shops, 0, SCRAPED_RETAILERS.length, (s): LiveStatus['shops'][number] | null => {
    if (!isObject(s) || !isShop(s.retailer)) return null;
    if (s.blockedUntil !== null && s.blockedUntil !== 'unknown' && !isTimestamp(s.blockedUntil)) return null;
    return { retailer: s.retailer, blockedUntil: s.blockedUntil };
  });
  return shops && allDifferent(shops.map((s) => s.retailer)) ? { ok: true, dailyChecks: raw.dailyChecks, shops } : null;
}

function normaliseProductList(raw: unknown): LiveProductView[] | null {
  if (!isObject(raw)) return null;
  const products = list(raw.products, 0, MAX_TRACKED_PRODUCTS, normaliseLiveProduct);
  return products && allDifferent(products.map((p) => p.id)) ? products : null;
}

// ── Talking to the server ──────────────────────────────────────────────────

const NOT_RUNNING =
  "PricePilot's local server isn't running. Open PowerShell in the PricePilot folder, run `npm.cmd run server`, then try again.";
const TOO_SLOW = "PricePilot's local server took too long to answer. Try again in a moment.";
const BAD_ANSWER = "PricePilot's local server sent something we couldn't use. Restart it, then try again.";
const NO_SUCH_PRODUCT = "PricePilot isn't tracking that product.";
const NO_SUCH_LISTING = "PricePilot isn't tracking that shop page.";

const badAnswer = () => new LiveError('server_error', BAD_ANSWER);

function errorFrom(body: unknown): LiveError {
  const e = isObject(body) ? body.error : null;
  if (!isObject(e) || !isOneOf(e.code, SERVER_ERROR_CODES) || !isText(e.message, 500)) return badAnswer();
  return new LiveError(e.code, e.message);
}

/** Checked before a request is built: an id of '..' would turn "refresh this product" into "refresh everything". */
function requireId(id: string, message: string): void {
  if (!isId(id)) throw new LiveError('not_found', message);
}

/** Talks to the local server. Checks the shape of everything it receives. */
export function createLiveClient(
  options: { baseUrl?: string; fetch?: typeof fetch; timeoutMs?: number } = {},
): LiveClient {
  const { baseUrl = LIVE_API_URL, fetch: customFetch, timeoutMs = DEFAULT_TIMEOUT_MS } = options;

  /** The status and parsed body. The body is undefined for 204, or when it isn't JSON. */
  async function exchange(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    body: object | undefined,
    signal: AbortSignal,
  ): Promise<{ status: number; body: unknown }> {
    const headers: Record<string, string> = { [LIVE_API_HEADER.name]: LIVE_API_HEADER.value };
    if (body) headers['Content-Type'] = 'application/json';
    const init: RequestInit = {
      method,
      headers,
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal,
      ...(body ? { body: JSON.stringify(body) } : {}),
    };
    let response: Response;
    try {
      // The browser's own fetch is called by name: it fails if it's called as another object's method.
      response = await (customFetch ? customFetch(baseUrl + path, init) : fetch(baseUrl + path, init));
    } catch {
      throw new LiveError('not_running', NOT_RUNNING);
    }
    if (response.status === 204) return { status: 204, body: undefined };
    try {
      return { status: response.status, body: JSON.parse(await response.text()) as unknown };
    } catch {
      return { status: response.status, body: undefined };
    }
  }

  /** `read` turns a good answer into a result, or null if it isn't what we asked for. */
  async function request<T>(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    read: (status: number, body: unknown) => T | null,
    body?: object,
  ): Promise<T> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A race, so the time limit covers the body too and holds even if the request ignores being cancelled.
    const tooSlow = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new LiveError('server_error', TOO_SLOW));
        controller.abort();
      }, timeoutMs);
    });
    try {
      const answer = await Promise.race([exchange(method, path, body, controller.signal), tooSlow]);
      if (answer.status >= 400) throw errorFrom(answer.body);
      const result = read(answer.status, answer.body);
      if (result === null) throw badAnswer();
      return result;
    } finally {
      clearTimeout(timer);
    }
  }

  const product = (expected: number, id?: string) => (status: number, body: unknown) => {
    const view = status === expected ? normaliseLiveProduct(body) : null;
    // An answer about some other product would show its prices under the wrong name.
    return view && (id === undefined || view.id === id) ? view : null;
  };
  const products = (expected: number) => (status: number, body: unknown) =>
    status === expected ? normaliseProductList(body) : null;

  return {
    status: () => request('GET', '/api/status', (s, body) => (s === 200 ? normaliseLiveStatus(body) : null)),
    listProducts: () => request('GET', '/api/products', products(200)),
    async getProduct(id) {
      requireId(id, NO_SUCH_PRODUCT);
      return request('GET', `/api/products/${id}`, product(200, id));
    },
    addProduct: (url) => request('POST', '/api/products', product(201), { url }),
    async addListing(productId, url) {
      requireId(productId, NO_SUCH_PRODUCT);
      return request('POST', `/api/products/${productId}/listings`, product(201, productId), { url });
    },
    async refreshProduct(id) {
      requireId(id, NO_SUCH_PRODUCT);
      return request('POST', `/api/products/${id}/refresh`, product(202, id), {});
    },
    refreshAll: () => request('POST', '/api/refresh', products(202), {}),
    async setTarget(id, amount) {
      requireId(id, NO_SUCH_PRODUCT);
      return request('PUT', `/api/products/${id}/target`, product(200, id), { amount });
    },
    setDailyChecks: (on) =>
      request('PUT', '/api/settings', (s, body) => (s === 200 ? normaliseLiveStatus(body) : null), { dailyChecks: on }),
    async removeProduct(id) {
      requireId(id, NO_SUCH_PRODUCT);
      await request('DELETE', `/api/products/${id}`, (s) => (s === 204 ? true : null));
    },
    async removeListing(productId, listingId) {
      requireId(productId, NO_SUCH_PRODUCT);
      requireId(listingId, NO_SUCH_LISTING);
      const read = product(200, productId);
      const { view } = await request('DELETE', `/api/products/${productId}/listings/${listingId}`, (s, body) => {
        if (s === 204) return { view: null };
        const left = read(s, body);
        return left && { view: left };
      });
      return view;
    },
  };
}

export type LoadedProduct = { mode: 'demo'; result: ProductResult } | { mode: 'live'; view: LiveProductView };

/** Product data in either mode. Demo never touches the server; live never falls back to demo. */
export async function loadProduct(id: string, mode: DataMode, client: LiveClient): Promise<LoadedProduct> {
  if (mode === 'demo') return { mode, result: getProduct(id, mode) };
  return { mode, view: await client.getProduct(id) };
}
