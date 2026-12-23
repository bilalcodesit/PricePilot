import { isValidGtin, type Money, type PageReading, type ProductIdentifiers, type UnreadableReason } from '@pricepilot/shared';
import {
  checkAvailability,
  cleanText,
  compareWithShown,
  isNotPlainProduct,
  isUsedCondition,
  priceWarning,
  readAmount,
  toAvailability,
} from './productData';
import type { PageReader } from './types';

/** /products/2tb-samsung-990-pro-m2-2280-pcie-40-x4-nvme-ssd */
const PRODUCT_PATH = /^\/products\/([a-z0-9][a-z0-9-]*)\/?$/i;

const slugOf = (path: string) => PRODUCT_PATH.exec(path)?.[1]?.toLowerCase() ?? null;

/** Scan publishes its data as attributes in the page (microdata), not as JSON-LD. */
const isItem = (el: Element, type: string) =>
  (el.getAttribute('itemtype') ?? '').split(/\s+/).some((t) => t.replace(/^https?:\/\/schema\.org\//, '') === type);

/** Walks up by hand: jsdom's `closest` takes seconds on a page with thousands of properties. */
function ownerOf(el: Element): Element | null {
  let owner = el.parentElement;
  while (owner && !owner.hasAttribute('itemscope')) owner = owner.parentElement;
  return owner;
}

/** Only this item's own properties: an item nested inside it, such as a related product, has its own. */
const props = (item: Element, name: string) =>
  [...item.querySelectorAll(`[itemprop~="${name}"]`)].filter((el) => ownerOf(el) === item);

const valueOf = (el: Element) => el.getAttribute('content') ?? el.getAttribute('href') ?? el.textContent;

/** The value, or null when it is missing or stated in different ways. */
function only(values: (string | null)[]): string | null {
  const distinct = [...new Set(values)];
  return distinct.length === 1 ? distinct[0]! : null;
}

/**
 * From the "Additional Information" table. It isn't marked up and sits outside
 * the product item, so it only counts if it also lists this product's Scan code.
 */
function readGtin(doc: Document, sku: string | null): string | null {
  const found: (string | null)[] = [];
  for (const table of doc.querySelectorAll('table')) {
    const cells = [...table.rows].map((row) => [0, 1].map((i) => cleanText(doc, row.cells[i]?.textContent, 60)));
    if (!sku || !cells.some(([label, value]) => label === 'Scan Code' && value === sku)) continue;
    found.push(...cells.filter(([label]) => /^(gtin|ean)$/i.test(label ?? '')).map(([, value]) => value ?? null));
  }
  const gtin = only(found);
  return gtin && isValidGtin(gtin) ? gtin : null;
}

export const scanReader: PageReader = {
  retailer: 'scan',

  isProductPage: (url) => PRODUCT_PATH.test(url.pathname),

  read(doc, url): PageReading {
    const fail = (reason: UnreadableReason): PageReading => ({ status: 'unreadable', reason });
    const slug = slugOf(url.pathname);
    if (!slug) return fail('no_product_data');

    const items = [...doc.querySelectorAll('[itemscope]')].filter((el) => isItem(el, 'Product') && !ownerOf(el));
    if (items.length === 0) return fail('no_product_data');

    // Scan's addresses hold no product code, so tie the data to this page by
    // the address the page gives for itself, and by its main heading.
    const canonical = doc.querySelector('link[rel="canonical"]')?.getAttribute('href');
    if (!canonical || !URL.canParse(canonical, url.href) || slugOf(new URL(canonical, url.href).pathname) !== slug) {
      return fail('product_mismatch');
    }
    const own = items.filter((el) => props(el, 'name').some((n) => n.tagName === 'H1'));
    if (own.length !== 1) return fail('product_mismatch');
    const item = own[0]!;

    const read = (name: string, max: number) => only(props(item, name).map((el) => cleanText(doc, valueOf(el), max)));
    const title = read('name', 300);
    if (!title) return fail('product_mismatch');

    const offers = props(item, 'offers');
    const conditions = [item, ...offers].flatMap((el) => props(el, 'itemCondition')).map(valueOf);
    if (isNotPlainProduct(title) || conditions.some(isUsedCondition)) return fail('product_mismatch');

    // Anything but a plain Offer is a price range.
    if (offers.some((o) => !isItem(o, 'Offer'))) return fail('ambiguous_price');
    const prices: Money[] = [];
    for (const offer of offers) {
      const currency = only(props(offer, 'priceCurrency').map(valueOf));
      const amounts = props(offer, 'price').map((el) => readAmount(valueOf(el), currency));
      if (amounts.length === 0) return fail('invalid_price');
      for (const amount of amounts) {
        if (!amount) return fail('invalid_price');
        prices.push(amount);
      }
    }
    const price = prices[0];
    if (!price) return fail('invalid_price');
    if (prices.some((p) => p.amount !== price.amount)) return fail('ambiguous_price');

    // The price by the heading. "Was" prices sit beside it in their own element.
    const areas = [...item.querySelectorAll('.product-prices')].filter((el) => el.closest('[itemscope]') === item);
    const warning = priceWarning(areas.map((el) => el.textContent).join(' '));
    if (warning) return fail(warning);
    const shown = compareWithShown(doc, price, areas.flatMap((el) => [...el.querySelectorAll('.price')].filter((p) => !p.closest('.wasPrice'))));
    if (shown === 'different') return fail('ambiguous_price');

    const identifiers: ProductIdentifiers = {};
    const mpn = read('mpn', 60);
    const sku = read('sku', 60);
    const gtin = readGtin(doc, sku);
    if (gtin) identifiers.gtin = gtin;
    if (mpn && mpn !== sku) identifiers.mpn = mpn;
    if (sku) identifiers.retailerSku = sku;

    const stock = new Set(offers.map((o) => toAvailability(only(props(o, 'availability').map(valueOf)))));
    return {
      status: 'product',
      product: {
        title,
        brand: read('brand', 80),
        identifiers,
        price,
        // Unknown. The page says "Free" for one courier, "£4.99" for pickup points and
        // "Free Delivery On Basket", with other options and any conditions left to checkout.
        deliveryCost: null,
        availability: stock.size === 1 ? checkAvailability([...stock][0]!, offers.map((o) => o.textContent).join(' ')) : 'unknown',
        confidence: shown === 'same' ? 'high' : 'medium',
      },
    };
  },
};
