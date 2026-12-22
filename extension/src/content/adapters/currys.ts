import { canonicalPageUrl, type PageDetection, type UnreadableReason } from '@pricepilot/shared';
import { cleanText, pageShowsPrice, readJsonLdProducts, readMetaProduct, type ProductData } from '../productData';
import type { RetailerAdapter } from './types';

/** /products/sony-wh1000xm5-wireless-headphones-black-10239123.html → 10239123 */
const PRODUCT_PATH = /^\/products\/(?:.*-)?(\d{6,10})\.html$/;

const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1));

/** Same product name, allowing for one being a shortened version of the other. */
function sameName(a: string, b: string): boolean {
  const [x, y] = [words(a), words(b)];
  const [small, big] = x.size <= y.size ? [x, y] : [y, x];
  return small.size >= 2 && [...small].every((w) => big.has(w));
}

export const currysAdapter: RetailerAdapter = {
  retailer: 'currys',

  isProductPage: (url) => PRODUCT_PATH.test(url.pathname),

  extract(doc, url, now): PageDetection {
    const fail = (reason: UnreadableReason): PageDetection => ({ status: 'unreadable', retailer: 'currys', reason });
    const code = PRODUCT_PATH.exec(url.pathname)?.[1];
    if (!code) return fail('no_product_data');

    // The page can also describe accessories and "customers also bought"
    // items, or still hold the previous product while a new one loads. Only
    // accept data tied to this page by its product code or its main heading.
    const heading = cleanText(doc.querySelector('h1')?.textContent);
    const belongsHere = (p: ProductData) => p.sku === code || (!!heading && sameName(p.title, heading));

    const published = readJsonLdProducts(doc);
    const meta = readMetaProduct(doc);
    const candidates = published.length > 0 ? published : meta ? [meta] : [];
    if (candidates.length === 0) return fail('no_product_data');

    const byCode = candidates.filter((p) => p.sku === code);
    const own = byCode.length > 0 ? byCode : candidates.filter(belongsHere);
    if (own.length === 0) return fail('product_mismatch');

    const failed = own.find((p) => !p.price.ok);
    if (failed && !failed.price.ok) return fail(failed.price.reason);
    const prices = own.flatMap((p) => (p.price.ok ? [p.price.price] : []));
    if (new Set(prices.map((p) => p.amount)).size > 1) return fail('ambiguous_price');

    const product = own[0]!;
    const price = prices[0]!;
    return {
      status: 'product',
      product: {
        retailer: 'currys',
        url: canonicalPageUrl(url.href),
        title: product.title,
        brand: product.brand,
        identifiers: { ...product.identifiers, retailerSku: code },
        price,
        availability: product.availability,
        confidence: pageShowsPrice(doc, price) ? 'high' : 'medium',
        source: 'user_observed',
        observedAt: now.toISOString(),
      },
    };
  },
};
