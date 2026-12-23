import {
  MAX_PLAUSIBLE_PRICE,
  MIN_PLAUSIBLE_PRICE,
  SCRAPED_RETAILERS,
  isValidGtin,
  retailerFromUrl,
} from '@pricepilot/shared';
import type {
  Availability,
  FetchFailure,
  ListingResult,
  Money,
  PageProduct,
  PageReading,
  ProductDataProvider,
  ProductIdentifiers,
  ProviderOffer,
  RetailerId,
  UnreadableReason,
} from '@pricepilot/shared';
import type { PageReader } from '@pricepilot/extraction';
import { JSDOM, VirtualConsole } from 'jsdom';
import type { PageFetcher } from './contract';

/** ProviderOffer has nowhere to say how sure the reading is, so it travels alongside. */
export interface ScrapedOffer extends ProviderOffer {
  confidence: PageProduct['confidence'];
}
export interface ScrapingProvider extends ProductDataProvider {
  fetchListing(url: string): Promise<ListingResult>;
}

const PROVIDER_ID = 'shop-pages';

/*
 * jsdom can't be interrupted, and the whole server waits for it, so extreme
 * pages are turned away first. It gets much slower as pages nest deeper or hold
 * more CSS: 1,000 deep, or 5 MB of CSS, takes over 15 seconds. The real shop pages
 * we have were at most 23 deep, with 12,000 tags and hardly any CSS.
 */
const MAX_HTML_LENGTH = 5_000_000;
const MAX_DEPTH = 60;
/** Start and end tags together. */
const MAX_TAGS = 30_000;
const MAX_CSS_LENGTH = 500_000;

/** Tags with no end tag, or that close by themselves when the next one starts. */
const DOES_NOT_NEST =
  /^(area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr|p|li|td|tr|th|dt|dd|option|tbody|thead|tfoot)$/;
/** Drawing shapes only end with "/>" or an end tag. Without either, each one nests in the last. */
const SHAPE = /^(path|circle|ellipse|line|polygon|polyline|rect|stop|use)$/;
/** Ending one of these leaves anything opened inside it open. */
const FORMATTING = /^(a|b|big|code|em|font|i|nobr|s|small|strike|strong|tt|u)$/;

/** A rough count made without parsing, so it takes milliseconds whatever the page holds. */
function isTooComplex(html: string): boolean {
  const open: string[] = [];
  let tags = 0;
  let css = 0;
  let cssEnd = 0;
  for (const { 0: tag, 1: slash, 2: rawName, index } of html.matchAll(/<(\/?)([a-z][a-z0-9-]*)[^<>]*>?/gi)) {
    if (++tags > MAX_TAGS) return true;
    const name = rawName!.toLowerCase();
    if (name === 'style' && !slash && index >= cssEnd) {
      const end = /<\/style/gi;
      end.lastIndex = index;
      cssEnd = end.exec(html)?.index ?? html.length;
      css += cssEnd - index;
      if (css > MAX_CSS_LENGTH) return true;
    }
    if (DOES_NOT_NEST.test(name)) continue;
    if (!slash) {
      if (SHAPE.test(name) && tag.endsWith('/>')) continue;
      open.push(name);
      // A table's rows and cells aren't counted by themselves, so it stands for them too.
      if (name === 'table') open.push('tbody', 'tr', 'td');
      if (open.length > MAX_DEPTH) return true;
      continue;
    }
    const at = open.lastIndexOf(name);
    // Like a browser, ignore an end tag with nothing to end, or one that would reach outside its table.
    if (at < 0 || (name !== 'table' && open.lastIndexOf('table') > at)) continue;
    if (FORMATTING.test(name)) open.splice(at, 1);
    else open.length = at;
  }
  return false;
}

/** The shop, if this is an address we're willing to read. Never Amazon. */
function supportedShop(url: string): RetailerId | null {
  const id = retailerFromUrl(url)?.id;
  return id && new URL(url).protocol === 'https:' && SCRAPED_RETAILERS.includes(id) ? id : null;
}

function readPage(reader: PageReader, html: string, url: string): PageReading {
  // By default jsdom runs no scripts and loads nothing. Its console is silenced: shops' CSS upsets it.
  const dom = new JSDOM(html, { url, virtualConsole: new VirtualConsole() });
  try {
    return reader.read(dom.window.document, new URL(url));
  } finally {
    dom.window.close();
  }
}

const AVAILABILITIES: readonly Availability[] = ['in_stock', 'limited_stock', 'out_of_stock', 'preorder', 'unknown'];
const isPounds = (m: Money | null | undefined, min: number): m is Money =>
  m?.currency === 'GBP' && Number.isSafeInteger(m.amount) && m.amount >= min && m.amount <= MAX_PLAUSIBLE_PRICE;
const shortText = (s: string | null | undefined, max: number) => s?.trim().slice(0, max) || null;

/** Page content is untrusted, so check what was read before anything relies on it. */
function checkedProduct(p: PageProduct): PageProduct | UnreadableReason {
  if (!isPounds(p.price, MIN_PLAUSIBLE_PRICE)) return 'invalid_price';
  const title = shortText(p.title, 300);
  if (!title) return 'no_product_data';

  const identifiers: ProductIdentifiers = {};
  const { gtin, mpn, retailerSku } = p.identifiers;
  // An identifier cut short would be a different identifier, so long ones are dropped.
  const usable = (s: string | undefined) => (s && s.trim().length <= 60 ? s.trim() : '');
  if (gtin && isValidGtin(gtin)) identifiers.gtin = gtin;
  if (usable(mpn)) identifiers.mpn = usable(mpn);
  if (usable(retailerSku)) identifiers.retailerSku = usable(retailerSku);

  return {
    title,
    brand: shortText(p.brand, 80),
    identifiers,
    price: { amount: p.price.amount, currency: 'GBP' },
    // Anything odd is unknown, never free.
    deliveryCost: isPounds(p.deliveryCost, 0) ? { amount: p.deliveryCost.amount, currency: 'GBP' } : null,
    availability: AVAILABILITIES.includes(p.availability) ? p.availability : 'unknown',
    confidence: p.confidence === 'high' ? 'high' : 'medium',
  };
}

/** Reads prices from shop pages, one address at a time. All contact with shops goes through `fetcher`. */
export function createScrapingProvider(options: {
  fetcher: PageFetcher;
  readerFor: (retailer: RetailerId) => PageReader | null;
  now?: () => Date;
}): ScrapingProvider {
  const { fetcher, readerFor, now = () => new Date() } = options;
  const failed = (reason: FetchFailure): ListingResult => ({
    status: 'failed',
    reason,
    checkedAt: now().toISOString(),
  });

  async function fetchListing(url: string): Promise<ListingResult> {
    const shop = supportedShop(url);
    if (!shop) return failed('unsupported_url');

    const page = await fetcher.fetchPage(url).catch(() => null);
    if (!page) return failed('network_error');
    if (page.status !== 'ok') return page;
    // Another shop's price must never be filed under this one.
    if (supportedShop(page.finalUrl) !== shop) return failed('bad_redirect');
    if (page.html.length > MAX_HTML_LENGTH || isTooComplex(page.html)) return failed('too_large');

    const unreadable = (reason: UnreadableReason): ListingResult => ({
      status: 'unreadable',
      reason,
      checkedAt: page.fetchedAt,
    });
    let product: PageProduct | UnreadableReason;
    try {
      const reader = readerFor(shop);
      if (!reader?.isProductPage(new URL(page.finalUrl))) return unreadable('no_product_data');
      const reading = readPage(reader, page.html, page.finalUrl);
      product = reading.status === 'product' ? checkedProduct(reading.product) : reading.reason;
      // We don't know where Currys shows its price, so its reader can't tell "not shown" from
      // "shows a different one". A shopper can check the page they have open. Nobody checks this one.
      if (shop === 'currys' && typeof product !== 'string' && product.confidence !== 'high') product = 'invalid_price';
    } catch {
      return unreadable('no_product_data');
    }
    if (typeof product === 'string') return unreadable(product);

    const offer: ScrapedOffer = {
      ...product,
      providerId: PROVIDER_ID,
      retailer: shop,
      modelNumber: product.identifiers.mpn ?? null,
      url: page.finalUrl,
      source: 'scraped',
      verifiedAt: page.fetchedAt,
    };
    return { status: 'ok', offer, fromCache: page.fromCache };
  }

  return {
    id: PROVIDER_ID,
    source: 'scraped',
    retailers: SCRAPED_RETAILERS,
    isConfigured: () => true,
    // Shops are only ever asked for pages the owner has added, never searched.
    findOffers: async () => [],
    fetchListing,
  };
}
