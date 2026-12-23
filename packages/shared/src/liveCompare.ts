import { isValidGtin } from './detection';
import { dailyLowest } from './history';
import { STALE_AFTER_MS } from './live';
import type { ListingMatch, LiveListingView, LiveProductView, LiveTarget, PageProduct, TrackedListing, TrackedProduct } from './live';
import { isBuyable, normaliseListingUrl, offerTotal, rankOffers } from './offers';
import type { MinorUnits, PriceObservation, RetailerListing } from './types';

/** Shorter part numbers than this are too likely to be shared by unrelated products. */
const MIN_MPN_LENGTH = 4;

/** Barcodes come in several lengths. Padded to 14 digits, the same one always looks the same. */
export function comparableGtin(gtin: string | undefined): string | null {
  // All zeros passes the check digit, but it's a placeholder.
  return gtin && isValidGtin(gtin) && /[1-9]/.test(gtin) ? gtin.padStart(14, '0') : null;
}

const compact = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/[\s\p{Pd}\u2212]+/gu, '');

/** Null when there's no usable part number: blank, very short, or a placeholder such as "N/A" or "0000". */
export function comparableMpn(mpn: string | undefined): string | null {
  const m = compact(mpn);
  return m.length >= MIN_MPN_LENGTH && /[1-9]/.test(m) ? m : null;
}

/**
 * Are these two pages selling exactly the same product? By barcode, then brand and part number.
 * Different barcodes don't rule out a match: makers use several for one product.
 */
export function confirmMatch(a: PageProduct, b: PageProduct): 'gtin' | 'mpn' | null {
  const gtin = comparableGtin(a.identifiers.gtin);
  if (gtin && gtin === comparableGtin(b.identifiers.gtin)) return 'gtin';

  const brand = compact(a.brand);
  const mpn = comparableMpn(a.identifiers.mpn);
  if (brand && brand === compact(b.brand) && mpn && mpn === comparableMpn(b.identifiers.mpn)) return 'mpn';
  return null;
}

/**
 * The listing the others are compared with: the first added that has been read.
 * Not simply the first added, or one blocked shop would stop the rest being compared.
 */
export const referenceListing = <T extends TrackedProduct['listings'][number]>(listings: readonly T[]): T | undefined =>
  listings.find((l) => l.latest);

/** How each listing matches the reference, directly or through other confirmed listings. */
function matchListings(listings: TrackedProduct['listings']): Map<string, ListingMatch> {
  const matches = new Map<string, ListingMatch>(listings.map((l) => [l.id, l.latest ? 'unconfirmed' : 'unknown']));
  const reference = referenceListing(listings);
  if (!reference) return matches;
  matches.set(reference.id, 'reference');

  const confirmed: PageProduct[] = [reference.latest!];
  const waiting = listings.filter((l) => l.latest && l !== reference);
  // One at a time, because each new match can confirm others. Barcodes first, as the stronger evidence.
  const confirmNext = (by: 'gtin' | 'mpn'): boolean => {
    const i = waiting.findIndex((l) => confirmed.some((c) => confirmMatch(c, l.latest!) === by));
    if (i < 0) return false;
    const [found] = waiting.splice(i, 1);
    matches.set(found!.id, by);
    confirmed.push(found!.latest!);
    return true;
  };
  while (confirmNext('gtin') || confirmNext('mpn'));
  return matches;
}

/** Clocks are corrected by small amounts all the time. */
const CLOCK_SLACK_MS = 5 * 60 * 1000;

/** Too old to compare. So is one from the future: the clock was wrong, so its real age is unknown. */
export function isStaleReading(checkedAt: string, now: number): boolean {
  const age = now - Date.parse(checkedAt);
  // Written this way round so that an unreadable date counts as stale.
  return !(age <= STALE_AFTER_MS && age >= -CLOCK_SLACK_MS);
}

/**
 * Did a later check find that the page no longer shows this price? Being blocked
 * or offline says nothing about the price. These do.
 */
export const isInDoubt = (l: Pick<TrackedListing, 'problem'>): boolean =>
  l.problem?.kind === 'unreadable' || (l.problem?.kind === 'failed' && l.problem.reason === 'not_found');

/**
 * One listing per real page: the one that says most recently what the page shows, even
 * if that is only that its price is in doubt. Two addresses can lead to the same page.
 */
export function newestPerPage<T extends TrackedListing>(listings: readonly T[]): T[] {
  const newest = new Map<string, T>();
  for (const l of listings) {
    const key = `${l.retailer}|${normaliseListingUrl(l.pageUrl ?? l.url)}`;
    const known = newest.get(key);
    const at = (x: T) =>
      Math.max(
        x.latest ? Date.parse(x.latest.checkedAt) : -Infinity,
        isInDoubt(x) && x.problem && x.problem.kind !== 'blocked' ? Date.parse(x.problem.at) : -Infinity,
      );
    if (!known || at(l) > at(known)) newest.set(key, l);
  }
  return [...newest.values()];
}

/** The best price that can be bought right now, on whatever basis the offers are ranked. Null if there isn't one. */
export function bestAmount(view: Pick<LiveProductView, 'ranked'>): MinorUnits | null {
  return view.ranked.find((o) => o.isCheapest && isBuyable(o.availability))?.comparableAmount ?? null;
}

/**
 * The target after looking at the latest prices. With no price to go on (all blocked,
 * unread or out of date) nothing is known to have changed, so it stays as it was.
 */
export function updateTarget(target: LiveTarget | null, view: Pick<LiveProductView, 'ranked'>, now: Date): LiveTarget | null {
  const best = bestAmount(view);
  if (!target || best === null) return target;
  if (best > target.amount) return target.reachedAt === null ? target : { ...target, reachedAt: null };
  return target.reachedAt === null ? { ...target, reachedAt: now.toISOString() } : target;
}

/** Everything the screens show for a tracked product. */
export function buildLiveView(
  product: TrackedProduct,
  observations: readonly PriceObservation[],
  options: { now: Date; checking: ReadonlySet<string> },
): LiveProductView {
  // The types only allow scraped readings, but this came from a file. Real and sample prices must never mix.
  const stored = product.listings.map((l) => (l.latest && l.latest.source !== 'scraped' ? { ...l, latest: null } : l));
  const matches = matchListings(stored);
  const listings: LiveListingView[] = stored.map((l) => ({
    ...l,
    match: matches.get(l.id)!,
    stale: !!l.latest && isStaleReading(l.latest.checkedAt, options.now.getTime()),
    checking: options.checking.has(l.id),
  }));

  const same = listings.filter((l) => l.match === 'reference' || l.match === 'gtin' || l.match === 'mpn');
  const sameIds = new Set(same.map((l) => l.id));

  // Repeats go first, so an old reading of a page can't affect how the others are ranked.
  const offers = newestPerPage(same).flatMap((l): RetailerListing[] =>
    l.latest && !l.stale && !isInDoubt(l)
      ? [
          {
            id: l.id,
            productId: product.id,
            retailer: l.retailer,
            url: l.url,
            price: l.latest.price,
            deliveryCost: l.latest.deliveryCost,
            availability: l.latest.availability,
            source: 'scraped',
            lastVerifiedAt: l.latest.checkedAt,
          },
        ]
      : [],
  );
  // A total with delivery can't be fairly ranked against a price without it.
  const beforeDelivery = offers.some((o) => !offerTotal(o));
  const delivery = new Map(offers.map((o) => [o.id, o.deliveryCost]));
  const ranked = rankOffers(beforeDelivery ? offers.map((o) => ({ ...o, deliveryCost: null })) : offers).map((o) => {
    const deliveryCost = delivery.get(o.id) ?? null;
    return { ...o, deliveryCost, total: offerTotal({ price: o.price, deliveryCost }) };
  });

  const reference = referenceListing(listings)?.latest;
  return {
    id: product.id,
    name: reference?.title ?? null,
    brand: reference?.brand ?? null,
    addedAt: product.addedAt,
    target: product.target,
    listings,
    ranked,
    beforeDelivery,
    history: dailyLowest(
      observations.filter((o) => o.source === 'scraped' && sameIds.has(o.listingId) && isBuyable(o.availability)),
    ),
  };
}
