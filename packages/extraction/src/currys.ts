import type { PageReading, UnreadableReason } from '@pricepilot/shared';
import {
  cleanText,
  isNotPlainProduct,
  pageShowsPrice,
  readJsonLdProducts,
  readMetaProduct,
  sameName,
  type ProductData,
} from './productData';
import type { PageReader } from './types';

/** /products/sony-wh1000xm5-wireless-headphones-black-10239123.html → 10239123 */
const PRODUCT_PATH = /^\/products\/(?:.*-)?(\d{6,10})\.html$/;

export const currysReader: PageReader = {
  retailer: 'currys',

  isProductPage: (url) => PRODUCT_PATH.test(url.pathname),

  read(doc, url): PageReading {
    const fail = (reason: UnreadableReason): PageReading => ({ status: 'unreadable', reason });
    const code = PRODUCT_PATH.exec(url.pathname)?.[1];
    if (!code) return fail('no_product_data');

    // The page can also describe accessories and "customers also bought"
    // items, or still hold the previous product while a new one loads. Only
    // accept data tied to this page by its product code or its main heading.
    const heading = cleanText(doc, doc.querySelector('h1')?.textContent);
    // Another Currys code means another product, however alike the names: two sizes often share one.
    const otherCode = (p: ProductData) => !!p.sku && p.sku !== code && /^\d{6,10}$/.test(p.sku);
    const belongsHere = (p: ProductData) => !otherCode(p) && !!heading && sameName(p.title, heading);

    const published = readJsonLdProducts(doc);
    const meta = readMetaProduct(doc);
    const candidates = published.length > 0 ? published : meta ? [meta] : [];
    if (candidates.length === 0) return fail('no_product_data');

    const byCode = candidates.filter((p) => p.sku === code);
    const own = byCode.length > 0 ? byCode : candidates.filter(belongsHere);
    if (own.length === 0) return fail('product_mismatch');
    if (own.some((p) => p.caveats.includes('not_new') || isNotPlainProduct(p.title)) || isNotPlainProduct(heading ?? '')) {
      return fail('product_mismatch');
    }

    const failed = own.find((p) => !p.price.ok);
    if (failed && !failed.price.ok) return fail(failed.price.reason);
    if (own.some((p) => p.caveats.includes('ex_vat'))) return fail('invalid_price');
    if (own.some((p) => p.caveats.includes('from_price'))) return fail('ambiguous_price');
    const prices = own.flatMap((p) => (p.price.ok ? [p.price.price] : []));
    if (new Set(prices.map((p) => p.amount)).size > 1) return fail('ambiguous_price');

    const product = own[0]!;
    const price = prices[0]!;
    return {
      status: 'product',
      product: {
        title: product.title,
        brand: product.brand,
        identifiers: { ...product.identifiers, retailerSku: code },
        price,
        // Unknown. We have no real Currys page to learn from.
        deliveryCost: null,
        availability: product.availability,
        confidence: pageShowsPrice(doc, price) ? 'high' : 'medium',
      },
    };
  },
};
