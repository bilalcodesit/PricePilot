import { RETAILERS } from './retailers';
import type { Availability, Money, RetailerListing } from './types';

/** A retailer listing enriched for display and comparison. */
export interface OfferView extends RetailerListing {
  retailerName: string;
  /** price + delivery. Null when the delivery cost is unknown. */
  total: Money | null;
  /** Amount used for ranking: total when known, otherwise price alone. */
  comparableAmount: number;
  isCheapest: boolean;
}

/** Can the shopper actually buy this right now? */
export function isBuyable(a: Availability): boolean {
  return a === 'in_stock' || a === 'limited_stock';
}

const AVAILABILITY_RANK: Record<Availability, number> = {
  in_stock: 0,
  limited_stock: 0,
  preorder: 1,
  unknown: 2,
  out_of_stock: 3,
};

export function offerTotal(listing: Pick<RetailerListing, 'price' | 'deliveryCost'>): Money | null {
  if (!listing.deliveryCost) return null;
  if (listing.deliveryCost.currency !== listing.price.currency) return null;
  return { amount: listing.price.amount + listing.deliveryCost.amount, currency: listing.price.currency };
}

/** Normalise a product URL for duplicate detection (drop query, hash, case, trailing slash). */
export function normaliseListingUrl(raw: string): string {
  try {
    const u = new URL(raw);
    return `${u.hostname.replace(/^www\./, '').toLowerCase()}${u.pathname.replace(/\/+$/, '').toLowerCase()}`;
  } catch {
    return raw.trim().toLowerCase();
  }
}

/**
 * Remove duplicate listings (same retailer + same product URL), keeping the
 * most recently verified one.
 */
export function dedupeListings<T extends RetailerListing>(listings: readonly T[]): T[] {
  const best = new Map<string, T>();
  for (const l of listings) {
    const key = `${l.productId}|${l.retailer}|${normaliseListingUrl(l.url)}`;
    const prev = best.get(key);
    if (!prev || Date.parse(l.lastVerifiedAt) > Date.parse(prev.lastVerifiedAt)) best.set(key, l);
  }
  return [...best.values()];
}

/**
 * Rank listings: buyable first, then pre-order, unknown, out of stock;
 * within each group, cheapest total first. The cheapest *buyable* offer
 * is flagged — an out-of-stock listing is never "cheapest".
 */
export function rankOffers(listings: readonly RetailerListing[]): OfferView[] {
  const views: OfferView[] = dedupeListings(listings).map((l) => {
    const total = offerTotal(l);
    return {
      ...l,
      retailerName: RETAILERS[l.retailer]?.name ?? l.retailer,
      total,
      comparableAmount: total ? total.amount : l.price.amount,
      isCheapest: false,
    };
  });

  views.sort(
    (a, b) =>
      AVAILABILITY_RANK[a.availability] - AVAILABILITY_RANK[b.availability] ||
      a.comparableAmount - b.comparableAmount ||
      a.retailerName.localeCompare(b.retailerName),
  );

  const cheapest = views.find((v) => isBuyable(v.availability));
  if (cheapest) cheapest.isCheapest = true;
  return views;
}
