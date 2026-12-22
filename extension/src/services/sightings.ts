import type { DetectedProduct } from '@pricepilot/shared';

/** How old a saved sighting may get before an unchanged price is saved again. */
const RESAVE_AFTER_MS = 60 * 60 * 1000;

const details = (d: DetectedProduct) =>
  JSON.stringify([
    d.url, d.title, d.brand, d.price.amount, d.availability, d.confidence,
    d.identifiers.gtin, d.identifiers.mpn, d.identifiers.retailerSku,
  ]);

/**
 * Is this sighting worth saving over the stored one? Yes when something
 * changed. If only the time differs, at most once an hour: enough to keep
 * "seen 2 hours ago" honest without writing on every page view.
 */
export function shouldRefresh(saved: DetectedProduct, seen: DetectedProduct): boolean {
  const age = Date.parse(seen.observedAt) - Date.parse(saved.observedAt);
  return age > 0 && (age >= RESAVE_AFTER_MS || details(saved) !== details(seen));
}
