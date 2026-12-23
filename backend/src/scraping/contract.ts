import type { FetchFailure, LiveProductView, LiveStatus, MinorUnits, RetailerId } from '@pricepilot/shared';

/** Interfaces between the parts of the local server. Each part is built and tested against these. */

export type FetchedPage =
  /** `finalUrl` is after redirects. `fetchedAt` is when it really came from the shop. */
  | { status: 'ok'; html: string; finalUrl: string; fetchedAt: string; fromCache: boolean }
  | { status: 'blocked'; until: string }
  | { status: 'failed'; reason: FetchFailure; checkedAt: string };

/** The only code allowed to contact a shop. Enforces every scraping rule itself. Never rejects. */
export interface PageFetcher {
  fetchPage(url: string): Promise<FetchedPage>;
  /** Null when the shop isn't blocked. 'unknown' when the record of it can't be read. */
  blockedUntil(retailer: RetailerId): Promise<string | 'unknown' | null>;
}

/** What the HTTP server calls. Methods reject with a LiveError for anything the user can fix. */
export interface TrackingService {
  status(): Promise<LiveStatus>;
  list(): Promise<LiveProductView[]>;
  get(productId: string): Promise<LiveProductView>;
  add(url: string): Promise<LiveProductView>;
  addListing(productId: string, url: string): Promise<LiveProductView>;
  refresh(productId: string): Promise<LiveProductView>;
  refreshAll(): Promise<LiveProductView[]>;
  /** In pence. Null clears it. */
  setTarget(productId: string, amount: MinorUnits | null): Promise<LiveProductView>;
  setDailyChecks(on: boolean): Promise<LiveStatus>;
  /** Check every page that is due its once-a-day check, if they are switched on. Contacts no shop otherwise. */
  checkDue(): Promise<void>;
  remove(productId: string): Promise<void>;
  removeListing(productId: string, listingId: string): Promise<LiveProductView | null>;
}
