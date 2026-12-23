import {
  LiveError,
  STALE_AFTER_MS,
  rankOffers,
  updateTarget,
  type LiveClient,
  type LiveListingView,
  type LiveProductView,
  type LiveStatus,
  type PageProduct,
  type RetailerId,
} from '@pricepilot/shared';

/** A made-up local server for tests. Its products are inventions and it contacts nothing. */

const HOUR = 3_600_000;
export const hoursAgo = (h: number) => new Date(Date.now() - h * HOUR).toISOString();
export const hoursAhead = (h: number) => hoursAgo(-h);

const HOSTS: Partial<Record<RetailerId, string>> = {
  currys: 'www.currys.co.uk',
  argos: 'www.argos.co.uk',
  scan: 'www.scan.co.uk',
  overclockers: 'www.overclockers.co.uk',
};

type ListingOptions = Partial<Omit<LiveListingView, 'latest'>> & {
  /** Pence. Leave out for a page that has never been read. */
  price?: number;
  /** Hours since it was read. Default 1. */
  read?: number;
  latest?: Partial<PageProduct>;
};

export function listing(retailer: RetailerId, { price, read = 1, latest, ...rest }: ListingOptions = {}): LiveListingView {
  const page: LiveListingView['latest'] =
    price === undefined
      ? null
      : {
          title: 'ACME Drive 2TB',
          brand: 'ACME',
          identifiers: { mpn: 'AD-2TB' },
          price: { amount: price, currency: 'GBP' },
          deliveryCost: null,
          availability: 'in_stock',
          confidence: 'high',
          ...latest,
          source: 'scraped',
          checkedAt: hoursAgo(read),
        };
  return {
    id: `${retailer}-1`,
    retailer,
    url: `https://${HOSTS[retailer]}/products/acme-drive`,
    addedAt: hoursAgo(48),
    problem: null,
    match: page ? 'mpn' : 'unknown',
    stale: page !== null && read * HOUR > STALE_AFTER_MS,
    checking: false,
    ...rest,
    latest: page,
  };
}

/** Ranks the way the server promises to: confirmed and fresh only. */
export function product(id: string, listings: LiveListingView[], extra: Partial<LiveProductView> = {}): LiveProductView {
  const fair = listings.filter((l) => l.latest && !l.stale && l.match !== 'unconfirmed' && l.match !== 'unknown');
  const beforeDelivery = fair.some((l) => !l.latest!.deliveryCost);
  const ranked = rankOffers(
    fair.map((l) => ({
      id: l.id,
      productId: id,
      retailer: l.retailer,
      url: l.url,
      price: l.latest!.price,
      deliveryCost: beforeDelivery ? null : l.latest!.deliveryCost,
      availability: l.latest!.availability,
      source: 'scraped' as const,
      lastVerifiedAt: l.latest!.checkedAt,
    })),
  ).map((o) => ({ ...o, deliveryCost: listings.find((l) => l.id === o.id)!.latest!.deliveryCost }));
  return {
    id,
    name: listings.find((l) => l.latest)?.latest?.title ?? null,
    brand: listings.find((l) => l.latest)?.latest?.brand ?? null,
    addedAt: hoursAgo(48),
    target: null,
    listings,
    ranked,
    beforeDelivery,
    history: [],
    ...extra,
  };
}

export const NOT_RUNNING = new LiveError('not_running', "The PricePilot server isn't running.");

/** Everything the fake was asked to do, in order, e.g. "listProducts" or "addProduct https://…". */
export interface FakeLiveClient extends LiveClient {
  calls: string[];
  /** What the server knows. Change it to change the next answer. */
  products: LiveProductView[];
  shops: LiveStatus['shops'];
  dailyChecks: boolean;
  /** When set, every request fails with it. */
  failure: LiveError | null;
}

export function createFakeLiveClient(products: LiveProductView[] = [], overrides: Partial<LiveClient> = {}): FakeLiveClient {
  const answer = async <T,>(call: string, make: () => T): Promise<T> => {
    fake.calls.push(call);
    if (fake.failure) throw fake.failure;
    return make();
  };
  const find = (id: string) => {
    const p = fake.products.find((x) => x.id === id);
    if (!p) throw new LiveError('not_found', "We couldn't find that product.");
    return p;
  };
  const put = (p: LiveProductView) => {
    fake.products = [...fake.products.filter((x) => x.id !== p.id), p];
    return p;
  };
  const recheck = (p: LiveProductView) => ({ ...p, listings: p.listings.map((l) => ({ ...l, checking: l.problem?.kind !== 'blocked' })) });
  const pageFor = (url: string) =>
    listing((Object.keys(HOSTS) as RetailerId[]).find((id) => url.includes(HOSTS[id]!.slice(4))) ?? 'scan', { url, checking: true });

  const fake: FakeLiveClient = {
    calls: [],
    products,
    shops: [
      { retailer: 'currys', blockedUntil: null },
      { retailer: 'argos', blockedUntil: null },
      { retailer: 'scan', blockedUntil: null },
      { retailer: 'overclockers', blockedUntil: null },
    ],
    dailyChecks: true,
    failure: null,
    status: () => answer('status', () => ({ ok: true, dailyChecks: fake.dailyChecks, shops: fake.shops })),
    listProducts: () => answer('listProducts', () => fake.products),
    getProduct: (id) => answer(`getProduct ${id}`, () => find(id)),
    addProduct: (url) => answer(`addProduct ${url}`, () => put(product('new', [pageFor(url)]))),
    addListing: (id, url) => answer(`addListing ${id} ${url}`, () => put({ ...find(id), listings: [...find(id).listings, pageFor(url)] })),
    refreshProduct: (id) => answer(`refreshProduct ${id}`, () => put(recheck(find(id)))),
    refreshAll: () => answer('refreshAll', () => (fake.products = fake.products.map(recheck))),
    setTarget: (id, amount) =>
      answer(`setTarget ${id} ${amount}`, () => {
        const p = find(id);
        const target = amount === null ? null : { amount, setAt: hoursAgo(0), reachedAt: null };
        return put({ ...p, target: updateTarget(target, p, new Date()) });
      }),
    setDailyChecks: (on) =>
      answer(`setDailyChecks ${on}`, () => {
        fake.dailyChecks = on;
        return { ok: true, dailyChecks: on, shops: fake.shops };
      }),
    removeProduct: (id) =>
      answer(`removeProduct ${id}`, () => {
        fake.products = fake.products.filter((p) => p.id !== id);
      }),
    removeListing: (id, listingId) =>
      answer(`removeListing ${id} ${listingId}`, () => {
        const p = find(id);
        const listings = p.listings.filter((l) => l.id !== listingId);
        fake.products = fake.products.filter((x) => x.id !== id);
        return listings.length > 0 ? put({ ...p, listings, ranked: p.ranked.filter((o) => o.id !== listingId) }) : null;
      }),
    ...overrides,
  };
  return fake;
}
