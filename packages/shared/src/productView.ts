import { isSourceAllowed } from './config';
import { calculateDealScore, type DealScore } from './dealScore';
import {
  computeHistoryStats,
  dailyLowest,
  hasSufficientHistory,
  type HistoryPoint,
  type HistoryStats,
} from './history';
import { isBuyable, rankOffers, type OfferView } from './offers';
import type { DataMode, Money, PriceObservation, Product, RetailerId, RetailerListing } from './types';

/**
 * Everything the UI needs to show one product: ranked offers, cheapest
 * offer, price history and deal score. Built the same way for demo and live
 * data; only the inputs differ.
 */
export interface ProductView {
  product: Product;
  mode: DataMode;
  offers: OfferView[];
  cheapest: OfferView | null;
  /** The offer on the page the user is currently viewing, if known. */
  viewing: OfferView | null;
  /** How much cheaper the cheapest offer is than the one being viewed. */
  saving: Money | null;
  history: {
    points: HistoryPoint[];
    stats: HistoryStats | null;
    sufficient: boolean;
  };
  dealScore: DealScore;
}

export interface BuildProductViewInput {
  product: Product;
  listings: readonly RetailerListing[];
  observations: readonly PriceObservation[];
  mode: DataMode;
  viewingRetailer?: RetailerId | null;
}

export function buildProductView(input: BuildProductViewInput): ProductView {
  const { product, mode } = input;

  // Enforce the demo/live separation rule at the single point where data
  // enters the UI: anything not allowed in this mode is dropped.
  const listings = input.listings.filter((l) => l.productId === product.id && isSourceAllowed(mode, l.source));
  const listingIds = new Set(listings.map((l) => l.id));
  const observations = input.observations.filter(
    (o) => listingIds.has(o.listingId) && isSourceAllowed(mode, o.source) && o.source !== 'user_observed',
  );

  const offers = rankOffers(listings);
  const cheapest = offers.find((o) => o.isCheapest) ?? null;
  const viewing = input.viewingRetailer ? (offers.find((o) => o.retailer === input.viewingRetailer) ?? null) : null;

  const points = dailyLowest(observations);
  const stats = computeHistoryStats(points);

  // The price being judged: what the user is looking at, else the cheapest.
  const subject = viewing ?? cheapest;
  const saving =
    viewing && cheapest && viewing.id !== cheapest.id && cheapest.comparableAmount < viewing.comparableAmount
      ? { amount: viewing.comparableAmount - cheapest.comparableAmount, currency: viewing.price.currency }
      : null;

  const alternatives = offers
    .filter((o) => subject && o.id !== subject.id && isBuyable(o.availability))
    .map((o) => ({ amount: o.comparableAmount, retailerName: o.retailerName }));

  const dealScore = calculateDealScore({
    current: subject ? subject.comparableAmount : null,
    historyCurrent: subject ? subject.price.amount : null,
    availability: subject?.availability ?? 'unknown',
    history: stats,
    alternatives,
    completeness: completeness(product, subject),
  });

  return {
    product,
    mode,
    offers,
    cheapest,
    viewing,
    saving,
    history: { points, stats, sufficient: hasSufficientHistory(stats) },
    dealScore,
  };
}

/** Fraction of key data fields that are present (0–1). */
export function completeness(product: Product, offer: OfferView | null): number {
  const checks = [
    !!product.modelNumber,
    !!(product.identifiers.gtin || product.identifiers.mpn),
    !!offer,
    !!offer?.deliveryCost,
    !!offer && offer.availability !== 'unknown',
  ];
  return checks.filter(Boolean).length / checks.length;
}
