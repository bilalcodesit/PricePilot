import { randomUUID } from 'node:crypto';
import { readerFor } from '@pricepilot/extraction';
import {
  LiveError,
  MAX_LISTINGS_PER_PRODUCT,
  MAX_TRACKED_PRODUCTS,
  RETAILERS,
  SCRAPED_RETAILERS,
  buildLiveView,
  canonicalPageUrl,
  comparableGtin,
  comparableMpn,
  normaliseListingUrl,
  referenceListing,
} from '@pricepilot/shared';
import type {
  ListingResult,
  LiveProductView,
  PageProduct,
  ProductDataProvider,
  ProductIdentifiers,
  RetailerId,
} from '@pricepilot/shared';
import type { JsonFile } from '../../storage/jsonFile';
import type { PageFetcher, TrackingService } from '../contract';
import type { ScrapedOffer } from '../provider';
import { isValidReading, loadState, shopFor } from './store';
import type { StoredListing, StoredProduct, TrackingState } from './store';

export interface LocalTrackingService extends TrackingService {
  /** Resolves when no checks are waiting or running. For tests. */
  whenIdle(): Promise<void>;
}

const SAVE_FAILED =
  "PricePilot couldn't save to its data file, so recent changes may be lost. Check that your disk isn't full, then try again.";

/** Is this reading of a page about a different product from the one it showed before? */
function isDifferentProduct(knownAs: ProductIdentifiers, before: PageProduct, after: PageProduct): boolean {
  const pairs = [
    [comparableGtin(knownAs.gtin), comparableGtin(after.identifiers.gtin)],
    [comparableMpn(knownAs.mpn), comparableMpn(after.identifiers.mpn)],
  ].filter(([a, b]) => a && b);
  if (pairs.length > 0) return pairs.some(([a, b]) => a !== b);
  // Neither can be compared. The shop's own code will do, as this is the same shop.
  const { retailerSku } = after.identifiers;
  if (knownAs.retailerSku && retailerSku) return knownAs.retailerSku !== retailerSku;
  return before.title !== after.title;
}

/**
 * Keeps the owner's products and their price history in one file, and checks
 * pages in the background when asked.
 *
 * If a page starts describing a different product, that listing's older prices
 * are deleted: they belong to something else, and losing some history is safer
 * than showing the wrong product's. Its match is worked out from the latest
 * reading every time, so that follows by itself.
 */
export function createTrackingService(options: {
  provider: ProductDataProvider;
  fetcher: PageFetcher;
  file: JsonFile;
  now?: () => Date;
  newId?: () => string;
  /** Whether an address looks like a product page, so search pages and the like are refused. */
  isProductUrl?: (url: URL, retailer: RetailerId) => boolean;
}): LocalTrackingService {
  const {
    provider,
    fetcher,
    file,
    now = () => new Date(),
    newId = randomUUID,
    // Without a reader for the shop we can't tell, so the check itself will say it's unreadable.
    isProductUrl = (url, retailer) => readerFor(retailer)?.isProductPage(url) ?? true,
  } = options;
  if (provider.source !== 'scraped' || !provider.fetchListing) {
    throw new Error(`Provider "${provider.id}" doesn't read shop pages`);
  }

  let state: TrackingState | null = null;
  /** `state` holds something the file doesn't, because saving it failed. */
  let unsaved = false;
  /** Listings waiting for, or in the middle of, a check. */
  const checking = new Set<string>();
  /** One queue per shop, so a removed listing can be skipped before its turn. Shops don't wait for each other. */
  const queues = new Map<RetailerId, Promise<void>>();

  // ── State ────────────────────────────────────────────────────────────────

  let lock: Promise<unknown> = Promise.resolve();
  /** Everything that touches `state` goes one at a time, so no change is lost. Never held while a shop is asked. */
  function exclusive<T>(work: () => Promise<T>): Promise<T> {
    const result = lock.then(work);
    lock = result.catch(() => {});
    return result;
  }

  async function save(next: TrackingState): Promise<void> {
    try {
      await file.write(next);
    } catch {
      throw new LiveError('server_error', SAVE_FAILED);
    }
    state = next;
    unsaved = false;
  }

  /** The current state, safely on disk. Retries a save that failed earlier, and says so if it still can't. */
  async function current(): Promise<TrackingState> {
    if (!state) {
      try {
        state = await loadState(file);
      } catch (e) {
        throw new LiveError('server_error', e instanceof Error ? e.message : "PricePilot couldn't open its data file.");
      }
    }
    if (unsaved) await save(state);
    return state;
  }

  const view = (s: TrackingState, product: StoredProduct): LiveProductView =>
    buildLiveView(
      { ...product, listings: product.listings.map(({ pageUrl: _, knownAs: __, ...listing }) => listing) },
      s.observations,
      { now: now(), checking },
    );

  function find(s: TrackingState, productId: string): StoredProduct {
    const product = s.products.find((p) => p.id === productId);
    if (!product) throw new LiveError('not_found', "That product isn't in your list. It may have been removed.");
    return product;
  }

  // ── Checks ───────────────────────────────────────────────────────────────

  const findListing = (s: TrackingState | null, id: string) =>
    s?.products.flatMap((p) => p.listings).find((l) => l.id === id);

  function enqueue(listing: StoredListing): void {
    if (checking.has(listing.id)) return;
    checking.add(listing.id);
    const { id, url, retailer } = listing;
    const before = queues.get(retailer) ?? Promise.resolve();
    queues.set(
      retailer,
      before.then(() => check(id, url)),
    );
  }

  async function check(id: string, url: string): Promise<void> {
    if (findListing(state, id)) {
      const result = await ask(url);
      await exclusive(async () => {
        // Together, so nobody sees "finished" next to the old price.
        checking.delete(id);
        const next = applyResult(state!, id, result);
        if (!next) return;
        // The reading is kept even if saving fails. `current()` tries again, and tells whoever asks next.
        state = next;
        unsaved = true;
        await save(next).catch(() => {});
      });
    }
    checking.delete(id);
  }

  async function ask(url: string): Promise<ListingResult> {
    try {
      return await provider.fetchListing!(url);
    } catch {
      return { status: 'failed', reason: 'network_error', checkedAt: now().toISOString() };
    }
  }

  /** Null when the listing was removed during its check, so there's nowhere to put the result. */
  function applyResult(s: TrackingState, id: string, result: ListingResult): TrackingState | null {
    const listing = findListing(s, id);
    if (!listing) return null;
    const withListing = (changes: Partial<StoredListing>): TrackingState => ({
      ...s,
      products: s.products.map((p) => ({
        ...p,
        listings: p.listings.map((l) => (l.id === id ? { ...l, ...changes } : l)),
      })),
    });

    // A failed check keeps the last good reading.
    if (result.status === 'blocked') return withListing({ problem: { kind: 'blocked', until: result.until } });
    if (result.status !== 'ok') {
      const at = result.checkedAt;
      return withListing({
        problem:
          result.status === 'unreadable'
            ? { kind: 'unreadable', reason: result.reason, at }
            : { kind: 'failed', reason: result.reason, at },
      });
    }

    const offer = result.offer as ScrapedOffer;
    const latest: NonNullable<StoredListing['latest']> = {
      title: offer.title,
      brand: offer.brand,
      identifiers: offer.identifiers,
      price: offer.price,
      deliveryCost: offer.deliveryCost,
      availability: offer.availability,
      confidence: offer.confidence ?? 'medium',
      source: 'scraped',
      checkedAt: offer.verifiedAt,
    };
    // Stamping `scraped` on a price from anywhere else would mix sources. Storing a bad one would damage the file.
    if (offer.source !== 'scraped' || shopFor(offer.url) !== listing.retailer || !isValidReading(latest)) {
      return withListing({ problem: { kind: 'unreadable', reason: 'invalid_price', at: now().toISOString() } });
    }

    const changed = !!listing.latest && isDifferentProduct(listing.knownAs, listing.latest, latest);
    const next = withListing({
      latest,
      problem: null,
      pageUrl: canonicalPageUrl(offer.url),
      knownAs: changed ? latest.identifiers : { ...listing.knownAs, ...latest.identifiers },
    });
    // One observation per real fetch. A cached page has the same time as before, so it replaces its own.
    const isSameFetch = (o: { listingId: string; observedAt: string }) =>
      o.listingId === id && o.observedAt === latest.checkedAt;
    return {
      ...next,
      observations: [
        ...s.observations.filter((o) => !isSameFetch(o) && !(changed && o.listingId === id)),
        {
          id: s.observations.find(isSameFetch)?.id ?? newId(),
          listingId: id,
          price: latest.price,
          availability: latest.availability,
          source: 'scraped',
          observedAt: latest.checkedAt,
        },
      ],
    };
  }

  // ── Adding ───────────────────────────────────────────────────────────────

  function newListing(s: TrackingState, rawUrl: string, productId?: string): StoredListing {
    const url = rawUrl.trim();
    const retailer = shopFor(url);
    if (!retailer) {
      const shops = SCRAPED_RETAILERS.map((id) => RETAILERS[id].name);
      throw new LiveError(
        'unsupported_url',
        `Paste a product page address starting with https:// from ${shops.slice(0, -1).join(', ')} or ${shops.at(-1)}.`,
      );
    }
    // None of these shops needs the query string to find a product, and it can hold tracking ids.
    const pageUrl = canonicalPageUrl(url);
    if (!isProductUrl(new URL(pageUrl), retailer)) {
      throw new LiveError(
        'unsupported_url',
        `That ${RETAILERS[retailer].name} address isn't a product page. Open the product itself and copy its address.`,
      );
    }

    const key = normaliseListingUrl(pageUrl);
    const owner = s.products.find((p) =>
      p.listings.some((l) => [l.url, l.pageUrl].some((known) => known && normaliseListingUrl(known) === key)),
    );
    if (owner) {
      const name = referenceListing(owner.listings)?.latest?.title;
      throw new LiveError(
        'already_added',
        owner.id === productId
          ? "You've already added that page to this product."
          : `You've already added that page${name ? ` under "${name}"` : ' to your list'}.`,
      );
    }
    return {
      id: newId(),
      retailer,
      url: pageUrl,
      addedAt: now().toISOString(),
      latest: null,
      problem: null,
      pageUrl: null,
      knownAs: {},
    };
  }

  // ── Service ──────────────────────────────────────────────────────────────

  return {
    async status() {
      const shops = await Promise.all(
        SCRAPED_RETAILERS.map(async (retailer) => ({ retailer, blockedUntil: await fetcher.blockedUntil(retailer) })),
      );
      return { ok: true, shops };
    },

    list: () =>
      exclusive(async () => {
        const s = await current();
        return s.products.map((p) => view(s, p));
      }),

    get: (productId) =>
      exclusive(async () => {
        const s = await current();
        return view(s, find(s, productId));
      }),

    add: (url) =>
      exclusive(async () => {
        const s = await current();
        const listing = newListing(s, url);
        if (s.products.length >= MAX_TRACKED_PRODUCTS) {
          throw new LiveError(
            'limit_reached',
            `You can track up to ${MAX_TRACKED_PRODUCTS} products. Remove one to add another.`,
          );
        }
        const product: StoredProduct = { id: newId(), addedAt: listing.addedAt, listings: [listing] };
        const next = { ...s, products: [...s.products, product] };
        await save(next);
        enqueue(listing);
        return view(next, product);
      }),

    addListing: (productId, url) =>
      exclusive(async () => {
        const s = await current();
        const product = find(s, productId);
        const listing = newListing(s, url, productId);
        if (product.listings.length >= MAX_LISTINGS_PER_PRODUCT) {
          throw new LiveError(
            'limit_reached',
            `A product can have up to ${MAX_LISTINGS_PER_PRODUCT} shop pages. Remove one to add another.`,
          );
        }
        const updated = { ...product, listings: [...product.listings, listing] };
        const next = { ...s, products: s.products.map((p) => (p === product ? updated : p)) };
        await save(next);
        enqueue(listing);
        return view(next, updated);
      }),

    refresh: (productId) =>
      exclusive(async () => {
        const s = await current();
        const product = find(s, productId);
        product.listings.forEach(enqueue);
        return view(s, product);
      }),

    refreshAll: () =>
      exclusive(async () => {
        const s = await current();
        s.products.flatMap((p) => p.listings).forEach(enqueue);
        return s.products.map((p) => view(s, p));
      }),

    remove: (productId) =>
      exclusive(async () => {
        const s = await current();
        const gone = new Set(find(s, productId).listings.map((l) => l.id));
        await save({
          ...s,
          products: s.products.filter((p) => p.id !== productId),
          observations: s.observations.filter((o) => !gone.has(o.listingId)),
        });
      }),

    removeListing: (productId, listingId) =>
      exclusive(async () => {
        const s = await current();
        const product = find(s, productId);
        const listings = product.listings.filter((l) => l.id !== listingId);
        if (listings.length === product.listings.length) {
          throw new LiveError('not_found', "That shop page isn't in this product. It may have been removed.");
        }
        const updated = { ...product, listings };
        const next = {
          ...s,
          products: s.products.flatMap((p) => (p !== product ? [p] : listings.length > 0 ? [updated] : [])),
          observations: s.observations.filter((o) => o.listingId !== listingId),
        };
        await save(next);
        return listings.length > 0 ? view(next, updated) : null;
      }),

    async whenIdle() {
      await lock;
      while (checking.size > 0) await Promise.all(queues.values());
    },
  };
}
