import type { UnreadableReason } from './detection';
import type { HistoryPoint } from './history';
import type { OfferView } from './offers';
import type { ProviderOffer } from './providers';
import type { Availability, MinorUnits, Money, ProductIdentifiers, RetailerId } from './types';

/**
 * Real prices, read from shop pages by the local server (/backend). This file is
 * the contract between the server and the extension. Types and fixed values only.
 */

/** What one shop page says about its product. Where the page came from is the caller's to record. */
export interface PageProduct {
  title: string;
  brand: string | null;
  /** `mpn` only when it is really the manufacturer's: some shops publish their own stock code as one. */
  identifiers: ProductIdentifiers;
  price: Money;
  /** Null means unknown, never free. */
  deliveryCost: Money | null;
  availability: Availability;
  /** high: published data and the text on the page agree. medium: only one could be read. */
  confidence: 'high' | 'medium';
}
export type PageReading =
  | { status: 'product'; product: PageProduct }
  | { status: 'unreadable'; reason: UnreadableReason };

/** Why a page could not be fetched. None of these mean the shop refused us: that is `blocked`. */
export type FetchFailure =
  | 'unsupported_url'
  | 'robots_disallowed'
  /** Its robots.txt is missing or could not be read, so we don't fetch. */
  | 'robots_unreadable'
  /** Redirected somewhere we won't follow. */
  | 'bad_redirect'
  | 'not_found'
  | 'not_html'
  | 'too_large'
  | 'timeout'
  | 'server_error'
  | 'network_error'
  /** Our own saved records can't be read or written, so no shop was asked. */
  | 'storage_error';

export type ListingResult =
  /** `offer.verifiedAt` is when the page was fetched, even if it came from the cache. */
  | { status: 'ok'; offer: ProviderOffer; fromCache: boolean }
  /** The shop refused us. Applies to the whole shop until `until`. */
  | { status: 'blocked'; until: string }
  | { status: 'unreadable'; reason: UnreadableReason; checkedAt: string }
  | { status: 'failed'; reason: FetchFailure; checkedAt: string };

/** The latest attempt, when it did not produce a price. */
export type ListingProblem =
  | { kind: 'blocked'; until: string }
  | { kind: 'unreadable'; reason: UnreadableReason; at: string }
  | { kind: 'failed'; reason: FetchFailure; at: string };

/**
 * reference:   the first listing added whose page has been read. The others are compared with it
 * gtin / mpn:  confirmed as the same product, and how
 * unconfirmed: neither matched. Shown, but never ranked
 * unknown:     its page hasn't been read yet, so there's nothing to compare
 */
export type ListingMatch = 'reference' | 'gtin' | 'mpn' | 'unconfirmed' | 'unknown';

/** One shop's page for a tracked product, as stored by the server. */
export interface TrackedListing {
  id: string;
  retailer: RetailerId;
  url: string;
  /** Where `url` leads after redirects. Missing or null until its page has been read. */
  pageUrl?: string | null;
  addedAt: string;
  /** The last successful reading. Kept when a later attempt fails. */
  latest: (PageProduct & { source: 'scraped'; checkedAt: string }) | null;
  problem: ListingProblem | null;
}
/** The price the owner is waiting for. */
export interface LiveTarget {
  amount: MinorUnits;
  setAt: string;
  /**
   * When a check last brought the best price down to the target. Null while it is above.
   * It stays the same while the price stays there, so one value means one notification.
   */
  reachedAt: string | null;
}
export interface TrackedProduct {
  id: string;
  addedAt: string;
  target: LiveTarget | null;
  /** In the order added. */
  listings: TrackedListing[];
}

export interface LiveListingView extends TrackedListing {
  match: ListingMatch;
  /** Last read more than STALE_AFTER_MS ago. Shown, but never ranked. */
  stale: boolean;
  /** Waiting for, or in the middle of, a check. */
  checking: boolean;
}
export interface LiveProductView {
  id: string;
  /** The reference's title, or null until a page has been read. */
  name: string | null;
  brand: string | null;
  addedAt: string;
  target: LiveTarget | null;
  listings: LiveListingView[];
  /** Only confirmed, fresh prices that a later check hasn't cast doubt on, best first. */
  ranked: OfferView[];
  /** At least one ranked shop's delivery cost is unknown, so all are ranked on item price alone. */
  beforeDelivery: boolean;
  /** Lowest confirmed, buyable item price seen each day. */
  history: HistoryPoint[];
}

export const STALE_AFTER_MS = 24 * 60 * 60 * 1000;
/** Shops the server will try. Never Amazon. */
export const SCRAPED_RETAILERS: readonly RetailerId[] = ['currys', 'argos', 'scan', 'overclockers'];
export const MAX_LISTINGS_PER_PRODUCT = 8;
export const MAX_TRACKED_PRODUCTS = 50;

/*
 * Server API. JSON only, at LIVE_API_URL.
 *
 *   GET    /api/status                                → LiveStatus
 *   GET    /api/products                              → { products: LiveProductView[] }
 *   GET    /api/products/:id                          → LiveProductView
 *   POST   /api/products               { url }        → 201 LiveProductView
 *   POST   /api/products/:id/listings  { url }        → 201 LiveProductView
 *   POST   /api/products/:id/refresh   {}             → 202 LiveProductView
 *   POST   /api/refresh                {}             → 202 { products: LiveProductView[] }
 *   PUT    /api/products/:id/target    { amount }     → LiveProductView. Pence, or null to clear it
 *   PUT    /api/settings               { dailyChecks } → LiveStatus
 *   DELETE /api/products/:id                          → 204
 *   DELETE /api/products/:id/listings/:listingId      → LiveProductView, or 204 if it was the last one
 *
 * Checks run in the background, because shops are asked at most once every 10
 * seconds. These calls return straight away with `checking: true`; ask again
 * until it is false. Adding a listing checks that one page.
 *
 * While it is running, and `dailyChecks` is on, the server also checks each page
 * by itself, at most once per UK day. It never does so for a page whose shop
 * refused last time: only a refresh asks again.
 *
 * Every request must carry LIVE_API_HEADER and come from an allowed origin.
 * Errors are { error: { code: LiveErrorCode, message } }, message in plain English.
 */
export const LIVE_API_PORT = 4317;
export const LIVE_API_URL = `http://127.0.0.1:${LIVE_API_PORT}`;
/** A header web pages can't send without the server's permission first. */
export const LIVE_API_HEADER = { name: 'X-PricePilot', value: '1' } as const;

export interface LiveStatus {
  ok: true;
  /** Whether the server checks each page once a day by itself while it is running. */
  dailyChecks: boolean;
  shops: { retailer: RetailerId; /** Null when not blocked. 'unknown' when our record of it can't be read. */ blockedUntil: string | 'unknown' | null }[];
}
export type LiveErrorCode =
  | 'invalid_request'
  | 'unsupported_url'
  | 'already_added'
  | 'limit_reached'
  | 'not_found'
  | 'forbidden'
  | 'server_error'
  /** Client side only: the server isn't running. */
  | 'not_running';

export class LiveError extends Error {
  readonly code: LiveErrorCode;
  constructor(code: LiveErrorCode, message: string) {
    super(message);
    this.name = 'LiveError';
    this.code = code;
  }
}

/** Every method rejects with a LiveError whose message is ready to show. */
export interface LiveClient {
  status(): Promise<LiveStatus>;
  listProducts(): Promise<LiveProductView[]>;
  getProduct(id: string): Promise<LiveProductView>;
  addProduct(url: string): Promise<LiveProductView>;
  addListing(productId: string, url: string): Promise<LiveProductView>;
  refreshProduct(id: string): Promise<LiveProductView>;
  refreshAll(): Promise<LiveProductView[]>;
  /** In pence. Null clears it. */
  setTarget(productId: string, amount: MinorUnits | null): Promise<LiveProductView>;
  setDailyChecks(on: boolean): Promise<LiveStatus>;
  removeProduct(id: string): Promise<void>;
  /** Null when that was the product's last listing, so the product has gone too. */
  removeListing(productId: string, listingId: string): Promise<LiveProductView | null>;
}
