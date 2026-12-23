import { Fragment, useState, type ReactNode } from 'react';
import { BookmarkCheck, BookmarkPlus } from 'lucide-react';
import {
  DETECTABLE_RETAILERS,
  RETAILERS,
  detectedProductId,
  findExactProduct,
  type DataMode,
  type DetectedProduct,
  type PageDetection,
  type Product,
  type UnreadableReason,
} from '@pricepilot/shared';
import { Button, Card, Notice, PriceAlertForm, PriceTicket, RetailerLink, useWatchlist } from '@pricepilot/ui';
import { messageOf } from '../services/errors';
import { listBrowsableProducts } from '../services/productService';

const WHY: Record<UnreadableReason, string> = {
  no_product_data: "This page doesn't include product details in a form we can read.",
  product_mismatch: "The details on this page seem to be for a different product, or one that isn't new. If it is new, try reloading the page.",
  ambiguous_price: "There's more than one price for this product, and we won't guess which one is yours. Try picking an exact version.",
  invalid_price: "We couldn't find a clear price in pounds for this product.",
};

const time = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

function DetectedCard({
  product,
  mode,
  withTarget,
  compare,
  onOpenSample,
}: {
  product: DetectedProduct;
  mode: DataMode;
  withTarget: boolean;
  compare?: (product: DetectedProduct) => ReactNode;
  onOpenSample: (product: Product) => void;
}) {
  const watchlist = useWatchlist();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const sample = findExactProduct(product, listBrowsableProducts(mode));
  const code = product.identifiers.retailerSku;
  const name = RETAILERS[product.retailer].name;
  const id = detectedProductId(product);
  const item = id ? watchlist.get(id) : undefined;

  /** Resolves to whether it worked; a failure is shown under the price. */
  async function run(change: () => Promise<void>): Promise<boolean> {
    setError(null);
    setBusy(true);
    try {
      await change();
      return true;
    } catch (e) {
      setError(messageOf(e, "We couldn't update your watchlist. Please try again."));
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Card className="p-4">
        <h2 className="line-clamp-3 text-[15px] font-bold leading-snug text-ink-strong">{product.title}</h2>
        {code && <p className="mt-1 text-xs text-ink-muted">{name} product code {code}</p>}
        <div className="mt-3">
          <PriceTicket
            retailer={name}
            price={product.price}
            source={product.source}
            availability={product.availability}
            note={`Read at ${time(product.observedAt)}`}
          />
        </div>
        {product.confidence === 'medium' && (
          <p className="mt-3 text-sm text-warning-700">
            We couldn't double-check this against the price shown on the page, so compare the two before relying on it.
          </p>
        )}
        {id ? (
          <Button
            fullWidth
            // Keeps its space until we know whether it's saved, so it never flips under the pointer.
            className={watchlist.loading ? 'invisible mt-3' : 'mt-3'}
            variant={item ? 'secondary' : 'primary'}
            leadingIcon={item ? <BookmarkCheck /> : <BookmarkPlus />}
            disabled={busy}
            onClick={() => void run(() => (item ? watchlist.remove(id) : watchlist.add(id, product)))}
          >
            {item ? 'Saved · Remove' : 'Save to watchlist'}
          </Button>
        ) : (
          <p className="mt-3 text-xs text-ink-muted">This page doesn't give a product code, so it can't be saved.</p>
        )}
        {error && <Notice tone="danger" className="mt-3">{error}</Notice>}
        {!compare && (
          <p className="mt-3 text-xs text-ink-muted">
            {mode === 'live' ? (
              'Keep PricePilot open beside the page to compare this with other shops.'
            ) : sample ? (
              <>
                Live prices from other shops aren't connected yet.{' '}
                <button
                  type="button"
                  onClick={() => onOpenSample(sample)}
                  className="font-semibold text-ink-strong underline underline-offset-2"
                >
                  See the sample comparison
                </button>{' '}
                for this product, with made-up prices.
              </>
            ) : (
              "Live prices from other shops aren't connected yet, so there's nothing to compare this with."
            )}
          </p>
        )}
      </Card>
      {compare?.(product)}
      {withTarget && id && item && (
        <div>
          <PriceAlertForm
            productId={id}
            item={item}
            currentPrice={product.price.amount}
            priceLabel="Price on this page"
            onSave={(target) => run(() => watchlist.setTarget(id, target))}
            onClear={() => void run(() => watchlist.setTarget(id, null))}
          />
          <p className="mt-2 px-1 text-xs text-ink-muted">
            Targets on saved products don't send notifications. Your watchlist shows when the price you last saw meets this one.
          </p>
        </div>
      )}
    </>
  );
}

function Message({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card className="p-4">
      <h2 className="text-base font-bold text-ink-strong">{title}</h2>
      <div className="mt-1 text-sm">{children}</div>
    </Card>
  );
}

/** What PricePilot can say about the page the shopper has open. */
export function PagePanel({
  detection,
  mode,
  withTarget = false,
  compare,
  onOpenSample,
}: {
  detection: PageDetection | null;
  mode: DataMode;
  /** Offer a target price for saved products. Needs the side panel's room. */
  withTarget?: boolean;
  /** Live mode: shows other shops' prices under the page's own. */
  compare?: (product: DetectedProduct) => ReactNode;
  onOpenSample: (product: Product) => void;
}) {
  if (detection?.status === 'product') {
    const { product } = detection;
    // Keyed by address so an error about one product never shows on another.
    return <DetectedCard key={product.url} product={product} mode={mode} withTarget={withTarget} compare={compare} onOpenSample={onOpenSample} />;
  }
  if (detection?.status === 'unreadable') {
    return <Message title="We can't read this price">{WHY[detection.reason]}</Message>;
  }
  return (
    <Message title="No product on this page">
      <p>
        Open a product at{' '}
        {DETECTABLE_RETAILERS.map((id, i, all) => (
          <Fragment key={id}>
            {i > 0 && (i === all.length - 1 ? ' or ' : ', ')}
            <RetailerLink href={RETAILERS[id].homepage} className="font-semibold text-ink-strong underline underline-offset-2">
              {RETAILERS[id].name}
            </RetailerLink>
          </Fragment>
        ))}{' '}
        and its price will appear here.
      </p>
      <p className="mt-2 text-xs text-ink-muted">
        Argos can't be read yet, and PricePilot doesn't read Amazon.
      </p>
    </Message>
  );
}
