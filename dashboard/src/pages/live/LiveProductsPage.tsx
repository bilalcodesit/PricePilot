import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router';
import { MAX_TRACKED_PRODUCTS } from '@pricepilot/shared';
import { Card, CardBody, EmptyState } from '@pricepilot/ui';
import { PageBody, PageHeader } from '../../components/Layout';
import { AddPageForm } from '../../live/AddPageForm';
import { LiveProblem } from '../../live/LiveProblem';
import { RefreshPrices } from '../../live/RefreshPrices';
import { TrackedProductRow } from '../../live/TrackedProductRow';
import { useLiveProducts } from '../../live/useLive';

export function LiveProductsPage() {
  const live = useLiveProducts();
  const products = live.data;
  const heading = useRef<HTMLHeadingElement>(null);
  const state = useLocation().state as { removed?: unknown } | null;
  const removed = typeof state?.removed === 'string' ? state.removed : null;

  // The Remove button that was pressed has gone, so give keyboard users somewhere to be.
  useEffect(() => {
    if (removed) heading.current?.focus();
  }, [removed]);

  return (
    <>
      <PageHeader title="Products" titleRef={heading} description="Real prices, read from the shops' own pages when you ask." />
      <PageBody>
        {removed && (
          <p role="status" className="text-sm text-ink">
            Removed {removed}.
          </p>
        )}
        <LiveProblem live={live} loadingLabel="Loading your products" />
        {products && (
          <>
            <Card>
              <CardBody>
                {products.length >= MAX_TRACKED_PRODUCTS ? (
                  <p className="text-sm text-ink">You're tracking {MAX_TRACKED_PRODUCTS} products, the most PricePilot can. Remove one to add another.</p>
                ) : (
                  <AddPageForm
                    label="Paste a product page's address"
                    button="Add product"
                    added="Added. We're checking the page now."
                    onAdd={async (url) => {
                      const added = await live.send((c) => c.addProduct(url));
                      live.set((now) => [...(now ?? []).filter((p) => p.id !== added.id), added]);
                    }}
                  />
                )}
              </CardBody>
            </Card>
            {products.length === 0 ? (
              <Card>
                <EmptyState
                  title="No products yet"
                  description="Open a product on a shop's website, copy its address and paste it above. Then open it here to add the same product from other shops."
                />
              </Card>
            ) : (
              <Card>
                <RefreshPrices
                  className="p-5"
                  listings={products.flatMap((p) => p.listings)}
                  onRefresh={() => live.run(async (c) => live.set(await c.refreshAll()))}
                />
                <ul className="divide-y divide-line border-t border-line">
                  {products.map((p) => (
                    <TrackedProductRow key={p.id} view={p} />
                  ))}
                </ul>
              </Card>
            )}
          </>
        )}
      </PageBody>
    </>
  );
}
