import {
  RETAILERS,
  SCRAPED_RETAILERS,
  formatMoney,
  isInDoubt,
  retailerFromUrl,
  type FetchFailure,
  type ListingProblem,
  type LiveListingView,
  type LiveProductView,
  type OfferView,
  type RetailerId,
  type UnreadableReason,
} from '@pricepilot/shared';

/** Everything the live screens say about prices and problems, in one place so they agree. */

export const SERVER_COMMAND = 'npm.cmd run server';

/** "Currys", "Currys and Argos", "Currys, Argos and Scan". */
export function joinNames(names: readonly string[], word: 'and' | 'or' = 'and'): string {
  if (names.length < 2) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} ${word} ${names.at(-1)}`;
}
export const shopName = (id: RetailerId) => RETAILERS[id].name;
export const shopNames = (listings: readonly LiveListingView[]) => [...new Set(listings.map((l) => shopName(l.retailer)))];
export const SUPPORTED_SHOPS = joinNames(SCRAPED_RETAILERS.map(shopName));

/** "today, 14:05", "yesterday, 14:05", "24 Dec, 14:05". */
export function formatDayTime(iso: string, now: Date = new Date()): string {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return 'an unknown time';
  const time = then.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (then.toDateString() === now.toDateString()) return `today, ${time}`;
  if (then.toDateString() === yesterday.toDateString()) return `yesterday, ${time}`;
  const year = then.getFullYear() === now.getFullYear() ? undefined : ('numeric' as const);
  return `${then.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year })}, ${time}`;
}

// ── Problems ──────────────────────────────────────────────────────────────

const UNREADABLE: Record<UnreadableReason, (shop: string) => string> = {
  no_product_data: (s) => `We couldn't find product details on ${s}'s page. Check the link goes to a single product.`,
  product_mismatch: (s) => `${s}'s page was for a different product, or one that isn't new, so we didn't use its price.`,
  ambiguous_price: (s) => `${s}'s page showed more than one possible price, and we don't guess.`,
  invalid_price: (s) => `${s}'s page didn't show a price we could read.`,
};

const FAILED: Record<FetchFailure, (shop: string) => string> = {
  unsupported_url: () => "This address isn't a page PricePilot can open. Remove it and paste the product page's address again.",
  robots_disallowed: (s) => `${s} asks automated tools not to read this page, so we didn't.`,
  robots_unreadable: (s) => `We couldn't read ${s}'s rules for automated tools, so we didn't open the page.`,
  bad_redirect: (s) => `${s} sent us on to an address we won't follow. Check the link still opens this product.`,
  not_found: (s) => `${s} says this page no longer exists. Check the link, or remove it.`,
  not_html: (s) => `This ${s} address opens a file, not a product page.`,
  too_large: (s) => `${s}'s page was too big to read safely.`,
  timeout: (s) => `${s} took too long to answer. Try again later.`,
  server_error: (s) => `${s}'s website had a problem. Try again later.`,
  network_error: (s) => `We couldn't reach ${s}. Check your internet connection, then refresh.`,
  storage_error: () => "PricePilot couldn't use its own saved files, so it didn't ask the shop. The server's PowerShell window says what's wrong.",
};

export function blockedText(retailer: RetailerId, until: string, now: Date = new Date()): string {
  const shop = shopName(retailer);
  if (!(Date.parse(until) > now.getTime())) {
    return `${shop} didn't allow PricePilot to read its pages last time. Refresh to ask again.`;
  }
  return `${shop} doesn't allow PricePilot to read its pages. We won't try to get round that, and we'll leave it alone until ${formatDayTime(until, now)}.`;
}

/** Why the latest check of this page gave no price. */
export function problemText(retailer: RetailerId, problem: ListingProblem, now: Date = new Date()): string {
  if (problem.kind === 'blocked') return blockedText(retailer, problem.until, now);
  const shop = shopName(retailer);
  return problem.kind === 'unreadable' ? UNREADABLE[problem.reason](shop) : FAILED[problem.reason](shop);
}

// ── Prices ────────────────────────────────────────────────────────────────

export function productName(view: LiveProductView): string {
  if (view.name) return view.name;
  const read = view.listings.find((l) => l.latest);
  if (read) return read.latest!.title;
  const shops = shopNames(view.listings);
  return shops.length > 0 ? `Product from ${joinNames(shops)}, not read yet` : 'Product not read yet';
}

/** Unknown is never "free". With `beforeDelivery`, `amount` leaves delivery out. */
export function deliveryText(offer: Pick<OfferView, 'deliveryCost'>, beforeDelivery: boolean): string {
  if (offer.deliveryCost === null) return 'Delivery cost unknown';
  if (offer.deliveryCost.amount === 0) return 'Free delivery';
  const cost = formatMoney(offer.deliveryCost.amount);
  return beforeDelivery ? `Plus ${cost} delivery` : `Includes ${cost} delivery`;
}

/** Said next to a price whose latest check gave no answer. Null when there's nothing to add. */
export function lastCheckNote(view: LiveProductView, offer: OfferView): string | null {
  const listing = view.listings.find((l) => l.id === offer.id);
  return listing?.problem && !listing.checking ? "We couldn't check it again since, so it may have changed." : null;
}

export type BestPrice =
  | { offer: OfferView; /** What was ranked: with delivery, unless `beforeDelivery`. */ amount: number; label: string }
  | { offer: null; /** Why there isn't one, and what to do. */ reason: string };

/** The best confirmed price that can be bought now, or a sentence saying why there isn't one. */
export function bestPrice(view: LiveProductView): BestPrice {
  const offer = view.ranked.find((o) => o.isCheapest);
  if (!offer) return { offer: null, reason: noPriceReason(view) };
  const only = view.ranked.length === 1;
  const label = only ? 'Only confirmed price' : 'Best price';
  return {
    offer,
    amount: view.beforeDelivery ? offer.price.amount : offer.comparableAmount,
    label: view.beforeDelivery ? `${label} before delivery` : label,
  };
}

/** Where the best price stands against the target. Null when there's no target. */
export function targetText(view: LiveProductView, now: Date = new Date()): { reached: boolean; text: string } | null {
  const { target } = view;
  if (!target) return null;
  const best = bestPrice(view);
  if (!best.offer) {
    const before = target.reachedAt ? ` The price last fell to your target ${formatDayTime(target.reachedAt, now)}.` : '';
    return { reached: false, text: `There's no up-to-date price to compare with it.${before}` };
  }
  const basis = view.beforeDelivery ? ', before delivery' : '';
  const gap = best.amount - target.amount;
  if (gap > 0) return { reached: false, text: `The best price is ${formatMoney(gap)} above it${basis}.` };
  const since = target.reachedAt ? ` since ${formatDayTime(target.reachedAt, now)}` : '';
  return { reached: true, text: `Reached${since}: ${formatMoney(best.amount)} at ${best.offer.retailerName}${basis}.` };
}

/** The shop everything is compared with, when its page has never been read: then nothing can be confirmed. */
export function unreadReference(view: LiveProductView): string | null {
  const reference = view.listings.find((l) => l.match === 'reference');
  return reference && !reference.latest ? shopName(reference.retailer) : null;
}

const isBlocked = (l: LiveListingView) => l.problem?.kind === 'blocked';

function noPriceReason(view: LiveProductView): string {
  const { ranked, listings } = view;
  if (ranked.length > 0) {
    if (ranked.every((o) => o.availability === 'out_of_stock')) {
      return ranked.length === 1 ? `Out of stock at ${ranked[0]!.retailerName}.` : 'Out of stock at every confirmed shop.';
    }
    return "None of the confirmed shops clearly says it's in stock.";
  }
  const read = listings.filter((l) => l.latest);
  if (read.length === 0) {
    if (listings.some((l) => l.checking)) return 'Checking the price now.';
    if (listings.length > 0 && listings.every(isBlocked)) {
      const shops = shopNames(listings);
      const others = SCRAPED_RETAILERS.map(shopName).filter((n) => !shops.includes(n));
      const next = others.length > 0 ? ` You can add this product from ${joinNames(others, 'or')} instead.` : '';
      return `${joinNames(shops)} ${shops.length === 1 ? "doesn't" : "don't"} allow PricePilot to read ${shops.length === 1 ? 'its' : 'their'} pages, so there's no price to show.${next}`;
    }
    return "We haven't been able to read a price yet.";
  }
  const confirmed = read.filter((l) => l.match !== 'unconfirmed' && l.match !== 'unknown');
  if (confirmed.length > 0 && confirmed.every((l) => l.stale)) {
    return 'The last confirmed price is more than a day old. Refresh to get an up-to-date one.';
  }
  if (confirmed.some(isInDoubt)) {
    return "The latest check couldn't confirm the last price we read, so we don't use it. The shop's entry in the product's details says why.";
  }
  const unread = unreadReference(view);
  if (unread) return `We compare every shop with the first one you added, ${unread}, and we haven't been able to read its page.`;
  return "We haven't confirmed that any of these prices are for the same product.";
}

// ── Refreshing ────────────────────────────────────────────────────────────

/** What a refresh starts from, so we can say honestly what it changed. */
export type RefreshStart = ReadonlyMap<string, { checkedAt: string | null; problemAt: string | null }>;

const problemAt = (l: LiveListingView) => (l.problem && l.problem.kind !== 'blocked' ? l.problem.at : null);

export function refreshStart(listings: readonly LiveListingView[]): RefreshStart {
  return new Map(listings.map((l) => [l.id, { checkedAt: l.latest?.checkedAt ?? null, problemAt: problemAt(l) }]));
}

const pages = (n: number) => `${n} page${n === 1 ? '' : 's'}`;

/** What a finished refresh did. Never suggests a kept price was read again. */
export function refreshOutcome(start: RefreshStart, listings: readonly LiveListingView[]): string {
  let read = 0;
  let failed = 0;
  let kept = 0;
  let waiting = 0;
  const blocked: LiveListingView[] = [];
  for (const l of listings) {
    const before = start.get(l.id);
    if (!before) continue;
    if (isBlocked(l)) blocked.push(l);
    else if (problemAt(l) !== before.problemAt && problemAt(l) !== null) failed++;
    else if (l.latest && l.latest.checkedAt !== before.checkedAt) read++;
    else if (l.problem?.kind === 'failed') waiting++;
    else kept++;
  }
  const said: string[] = [];
  if (read > 0) said.push(`${pages(read)} read again.`);
  if (kept > 0) said.push(`${pages(kept)} kept as ${kept === 1 ? 'it was' : 'they were'}: we read a page at most once every 6 hours.`);
  if (waiting > 0) said.push(`${pages(waiting)} not tried again yet: after a problem, we wait at least 15 minutes.`);
  if (failed > 0) said.push(`${pages(failed)} couldn't be read.`);
  if (blocked.length > 0) {
    const shops = shopNames(blocked);
    said.push(`${joinNames(shops)} ${shops.length === 1 ? "doesn't" : "don't"} allow PricePilot, so we left ${shops.length === 1 ? 'it' : 'them'} alone.`);
  }
  return said.join(' ');
}

// ── Adding a page ─────────────────────────────────────────────────────────

/** Tidy a pasted address, or say what's wrong with it. The server checks again. */
export function readPastedUrl(input: string): { ok: true; url: string } | { ok: false; message: string } {
  const text = input.trim();
  if (!text) return { ok: false, message: "Paste the address of a shop's product page." };
  const url = /^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`;
  if (!URL.canParse(url)) return { ok: false, message: "That isn't a web address. Copy it from the top of your browser." };
  const shop = retailerFromUrl(url);
  if (!shop || !SCRAPED_RETAILERS.includes(shop.id)) {
    return { ok: false, message: `PricePilot can only read pages from ${SUPPORTED_SHOPS}.` };
  }
  if (!url.startsWith('https://')) return { ok: false, message: 'The address needs to start with https://' };
  return { ok: true, url };
}
