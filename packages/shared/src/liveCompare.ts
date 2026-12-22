import type { LiveProductView, PageProduct, TrackedProduct } from './live';
import type { PriceObservation } from './types';

/** Are these two pages selling exactly the same product? By barcode, then brand and part number. */
export function confirmMatch(_a: PageProduct, _b: PageProduct): 'gtin' | 'mpn' | null {
  throw new Error('not built yet');
}

/** Everything the screens show for a tracked product. */
export function buildLiveView(
  _product: TrackedProduct,
  _observations: readonly PriceObservation[],
  _options: { now: Date; checking: ReadonlySet<string> },
): LiveProductView {
  throw new Error('not built yet');
}
