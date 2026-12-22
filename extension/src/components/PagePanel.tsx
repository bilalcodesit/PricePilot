import type { ReactNode } from 'react';
import {
  DETECTABLE_RETAILERS,
  RETAILERS,
  findExactProduct,
  type DataMode,
  type DetectedProduct,
  type PageDetection,
  type Product,
  type UnreadableReason,
} from '@pricepilot/shared';
import { Button, Card, PriceTicket, RetailerLink } from '@pricepilot/ui';
import { listBrowsableProducts } from '../services/productService';

const WHY: Record<UnreadableReason, string> = {
  no_product_data: "This page doesn't include product details in a form we can read.",
  product_mismatch: 'The details on this page seem to describe a different product. Reloading the page usually fixes this.',
  ambiguous_price: "There's more than one price for this product, and we won't guess which one is yours. Try picking an exact version.",
  invalid_price: "We couldn't find a clear price in pounds for this product.",
};

const time = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

function DetectedCard({
  product,
  mode,
  onOpenSample,
}: {
  product: DetectedProduct;
  mode: DataMode;
  onOpenSample: (product: Product) => void;
}) {
  const sample = findExactProduct(product, listBrowsableProducts(mode));
  const code = product.identifiers.retailerSku;
  const name = RETAILERS[product.retailer].name;
  return (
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
      <div className="mt-4 border-t border-line pt-3">
        {sample ? (
          <>
            <p className="text-sm">
              Live prices from other shops aren't connected yet. This product is in our sample set, so you can see how the
              comparison will look with made-up prices.
            </p>
            <Button variant="secondary" size="sm" fullWidth className="mt-3" onClick={() => onOpenSample(sample)}>
              See the sample comparison
            </Button>
          </>
        ) : (
          <p className="text-sm">Live prices from other shops aren't connected yet, so there's nothing to compare this with.</p>
        )}
      </div>
    </Card>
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
  onOpenSample,
}: {
  detection: PageDetection | null;
  mode: DataMode;
  onOpenSample: (product: Product) => void;
}) {
  if (detection?.status === 'product') {
    return <DetectedCard product={detection.product} mode={mode} onOpenSample={onOpenSample} />;
  }
  if (detection?.status === 'unreadable') {
    return <Message title="We can't read this price">{WHY[detection.reason]}</Message>;
  }
  const later = Object.values(RETAILERS).filter((r) => !DETECTABLE_RETAILERS.includes(r.id));
  return (
    <Message title="No product on this page">
      <p>
        Open a product at{' '}
        {DETECTABLE_RETAILERS.map((id) => (
          <RetailerLink key={id} href={RETAILERS[id].homepage} className="font-semibold text-ink-strong underline underline-offset-2">
            {RETAILERS[id].name}
          </RetailerLink>
        ))}{' '}
        and its price will appear here.
      </p>
      <p className="mt-2 text-xs text-ink-muted">
        Still to come: {new Intl.ListFormat('en-GB').format(later.map((r) => r.name))}.
      </p>
    </Message>
  );
}
