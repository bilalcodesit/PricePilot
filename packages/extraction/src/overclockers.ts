import { isValidGtin, type PageReading, type ProductIdentifiers, type UnreadableReason } from '@pricepilot/shared';
import {
  checkAvailability,
  cleanText,
  compareWithShown,
  isNotPlainProduct,
  priceWarning,
  readJsonLdProducts,
  sameName,
} from './productData';
import type { PageReader } from './types';

/** Where product pages live now: /samsung-990-pro-2tb-…-solid-state-drive/HD-24R-SA.html */
const CURRENT_PATH = /^\/(?:[^/]+\/)+([A-Z0-9]+(?:-[A-Z0-9]+)+)\.html$/;
/** Older links, which redirect to the form above: /samsung-990-pro-…-solid-state-drive-hd-24r-sa.html */
const OLDER_PATH = /^\/(?:[^/]+\/)*[^/]+-([a-z]{2}-(?=[a-z]*\d)[a-z0-9]{3}-[a-z]{2})\.html$/i;

const codeFrom = (url: URL) => (CURRENT_PATH.exec(url.pathname) ?? OLDER_PATH.exec(url.pathname))?.[1]?.toUpperCase() ?? null;

const compact = (s: string) => s.toUpperCase().replace(/[\s-]+/g, '');

/** The values listed under one label by the heading, such as "MPN". */
function attributes(doc: Document, label: string): string[] {
  const values = [...doc.querySelectorAll('.product-attributes .product-attributes-label')]
    .filter((el) => el.textContent.trim().toUpperCase() === label)
    .map((el) => cleanText(doc, el.parentElement?.querySelector('.product-attributes-value')?.textContent, 60));
  return [...new Set(values.filter((v) => v !== null))];
}

/** The value everything agrees on, or null. */
function agreed(values: string[], same: (s: string) => string = (s) => s): string | null {
  return new Set(values.map(same)).size === 1 ? values[0]! : null;
}

export const overclockersReader: PageReader = {
  retailer: 'overclockers',

  isProductPage: (url) => codeFrom(url) !== null,

  read(doc, url): PageReading {
    const fail = (reason: UnreadableReason): PageReading => ({ status: 'unreadable', reason });
    const code = codeFrom(url);
    if (!code) return fail('no_product_data');

    const published = readJsonLdProducts(doc);
    if (published.length === 0) return fail('no_product_data');

    // The code decides. The heading only helps when no code was published,
    // because two sizes of the same product have nearly the same name.
    const heading = cleanText(doc, doc.querySelector('h1')?.textContent);
    const byCode = published.filter((p) => p.sku?.toUpperCase() === code);
    const own = byCode.length > 0 ? byCode : published.filter((p) => !p.sku && !!heading && sameName(p.title, heading));
    if (own.length === 0) return fail('product_mismatch');
    if (own.some((p) => p.caveats.includes('not_new') || isNotPlainProduct(p.title)) || isNotPlainProduct(heading ?? '')) {
      return fail('product_mismatch');
    }

    const failed = own.find((p) => !p.price.ok);
    if (failed && !failed.price.ok) return fail(failed.price.reason);
    if (own.some((p) => p.caveats.includes('ex_vat'))) return fail('invalid_price');
    if (own.some((p) => p.caveats.includes('from_price'))) return fail('ambiguous_price');
    const prices = own.flatMap((p) => (p.price.ok ? [p.price.price] : []));
    const price = prices[0]!;
    if (prices.some((p) => p.amount !== price.amount)) return fail('ambiguous_price');

    // The buying panel for this code. The page also shows finance examples and a basket total.
    const boxes = [...doc.querySelectorAll('.product-detail-cta-box[data-pid]')];
    const panels = boxes.filter((el) => el.getAttribute('data-pid')!.toUpperCase() === code);
    // In an open page, choosing another version can swap the panel while the address and published data stay as they were.
    if (boxes.length > 0 && panels.length === 0) return fail('product_mismatch');
    const warning = priceWarning(panels.flatMap((el) => [...el.querySelectorAll('.js-prices-add-to-cart-actions')]).map((el) => el.textContent).join(' '));
    if (warning) return fail(warning);
    const areas = panels.flatMap((el) => [...el.querySelectorAll('.js-price')]).flatMap((el) => {
      const current = [...el.querySelectorAll('.js-sales')];
      return current.length > 0 ? current : [el];
    });
    const shown = compareWithShown(doc, price, areas);
    if (shown === 'different') return fail('ambiguous_price');

    const product = own[0]!;
    const identifiers: ProductIdentifiers = { retailerSku: code };
    // Overclockers publishes its own stock code as the "mpn". The maker's is only in the list on the page.
    const mpns = [...attributes(doc, 'MPN'), ...own.flatMap((p) => p.identifiers.mpn ?? [])].filter((m) => compact(m) !== compact(code));
    const mpn = agreed(mpns, compact);
    const gtin = agreed([...attributes(doc, 'EAN').filter(isValidGtin), ...own.flatMap((p) => p.identifiers.gtin ?? [])]);
    if (mpn) identifiers.mpn = mpn;
    if (gtin) identifiers.gtin = gtin;

    const availability = agreed(own.map((p) => p.availability)) ? product.availability : 'unknown';
    const wording = panels.flatMap((el) => [...el.querySelectorAll('.product-availability-message')]).map((el) => el.textContent).join(' ');
    return {
      status: 'product',
      product: {
        title: product.title,
        brand: product.brand,
        identifiers,
        price,
        // Unknown. The published £3.99 is for one service, "Standard Delivery" (7 to 10
        // days), while the page itself offers next-day delivery without giving its cost.
        deliveryCost: null,
        availability: checkAvailability(availability, wording),
        confidence: shown === 'same' ? 'high' : 'medium',
      },
    };
  },
};
