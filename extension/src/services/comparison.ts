import {
  SCRAPED_RETAILERS,
  STALE_AFTER_MS,
  confirmMatch,
  formatMoney,
  isBuyable,
  normaliseListingUrl,
  rankOffers,
  type DetectedProduct,
  type LiveListingView,
  type LiveProductView,
  type PageProduct,
} from '@pricepilot/shared';

/**
 * Compares the price on the open page with the ones the local server read.
 * The page's price stays `user_observed`: it is only ever compared here, never
 * sent to the server or put into its ranking.
 */

/** Pages don't tell us their delivery cost, so it stays unknown. */
const asPage = (p: DetectedProduct): PageProduct => ({ ...p, deliveryCost: null });
const sameAddress = (a: string, b: string) => normaliseListingUrl(a) === normaliseListingUrl(b);

export const canCompare = (page: DetectedProduct) => SCRAPED_RETAILERS.includes(page.retailer);

/** The tracked product this page belongs to: by its address, or failing that by barcode or part number. */
export function findTracked(page: DetectedProduct, products: readonly LiveProductView[]): LiveProductView | null {
  return (
    products.find((p) => p.listings.some((l) => sameAddress(l.url, page.url))) ??
    // A listing not confirmed as that product says nothing about it, even if it matches this page.
    products.find((p) => p.listings.some((l) => l.latest && l.match !== 'unconfirmed' && confirmMatch(asPage(page), l.latest))) ??
    null
  );
}

const isOld = (iso: string, now: number) => !(now - Date.parse(iso) <= STALE_AFTER_MS);

export interface OtherShop {
  listing: LiveListingView;
  /** Matched to this page by barcode or part number, directly or through another shop that was. */
  confirmed: boolean;
  /** Read more than a day ago. Worked out here too, as the panel can stay open for days. */
  stale: boolean;
  /** Lowest confirmed, up-to-date price that can be bought now. */
  best: boolean;
}
export interface Comparison {
  /** This page's own listing, when it is tracked. */
  own: LiveListingView | null;
  /** Best first; the ones we can't compare come last. */
  others: OtherShop[];
  /** What the comparison says, in words. Null when there is nothing safe to compare. */
  verdict: string | null;
}

export function compareWithPage(page: DetectedProduct, view: LiveProductView, now = Date.now()): Comparison {
  const own = view.listings.find((l) => sameAddress(l.url, page.url)) ?? null;
  const others = view.listings.filter((l) => l !== own);

  // The server can only compare with pages it has read. When this shop blocks it,
  // the open page is what tells us whether the other shops sell the same thing.
  const known: PageProduct[] = [asPage(page), ...(own?.latest ? [own.latest] : [])];
  const confirmed = new Set<string>();
  for (let before = -1; before !== confirmed.size; ) {
    before = confirmed.size;
    for (const l of others) {
      if (!l.latest || confirmed.has(l.id) || !known.some((k) => confirmMatch(k, l.latest!))) continue;
      confirmed.add(l.id);
      known.push(l.latest);
    }
  }

  // This page's delivery cost is unknown, so everything is compared before delivery.
  const ranked = rankOffers(
    others.flatMap((l) =>
      l.latest && confirmed.has(l.id) && !isOld(l.latest.checkedAt, now)
        ? [{
            id: l.id, productId: view.id, retailer: l.retailer, url: l.url, price: l.latest.price, deliveryCost: null,
            availability: l.latest.availability, source: l.latest.source, lastVerifiedAt: l.latest.checkedAt,
          }]
        : [],
    ),
  );
  const best = ranked.find((o) => o.isCheapest);
  const place = (l: LiveListingView) => {
    const i = ranked.findIndex((o) => o.id === l.id);
    return i < 0 ? ranked.length : i;
  };

  return {
    own,
    others: [...others]
      .sort((a, b) => place(a) - place(b))
      .map((listing) => ({
        listing,
        confirmed: confirmed.has(listing.id),
        stale: !!listing.latest && isOld(listing.latest.checkedAt, now),
        best: listing.id === best?.id,
      })),
    verdict: verdict(page, ranked.length, best, now),
  };
}

function verdict(
  page: DetectedProduct,
  compared: number,
  best: { retailerName: string; price: { amount: number } } | undefined,
  now: number,
): string | null {
  if (compared === 0) return null;
  if (isOld(page.observedAt, now)) return 'The price on this page was read more than a day ago. Reload the page to compare it.';
  if (!best) return "None of the other shops clearly says it's in stock.";

  const gap = page.price.amount - best.price.amount;
  if (gap > 0) return `${best.retailerName} is ${formatMoney(gap)} cheaper than this page, before delivery.`;
  const said =
    gap === 0
      ? `This page and ${best.retailerName} have the same price, before delivery.`
      : `This page is ${formatMoney(-gap)} cheaper than the best other price, before delivery.`;
  if (isBuyable(page.availability)) return said;
  const but = {
    out_of_stock: "it's out of stock here",
    preorder: "it's only on pre-order here",
    unknown: "we can't tell if it's in stock here",
  }[page.availability as 'out_of_stock' | 'preorder' | 'unknown'];
  return `${said} But ${but}.`;
}
