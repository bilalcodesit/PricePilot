import { useEffect, useRef } from 'react';
import { MAX_TRACKED_PRODUCTS, type LiveClient } from '@pricepilot/shared';
import { Card } from '@pricepilot/ui';
import { AddPageForm } from './AddPageForm';
import { Failure } from './Failure';
import { LiveProblem } from './LiveProblem';
import { RefreshPrices } from './RefreshPrices';
import { TrackedProductRow } from './TrackedProductRow';
import { useLiveProducts, useLiveStatus } from './useLive';
import { formatDayTime, shopName } from './wording';

/** Shops that are being left alone. Nothing when there's nothing to say. */
function LeftAlone({ client }: { client: LiveClient }) {
  const { data } = useLiveStatus(client);
  const shops = (data?.shops ?? []).filter((s) => s.blockedUntil === 'unknown' || (s.blockedUntil && Date.parse(s.blockedUntil) > Date.now()));
  if (shops.length === 0) return null;
  return (
    <Card className="p-4">
      <h2 className="text-base font-bold text-ink-strong">Shops we're leaving alone</h2>
      <p className="mt-0.5 text-xs text-ink-muted">If a shop turns PricePilot away, we leave it alone for a day. After that, we ask again only when you refresh.</p>
      <ul className="mt-2 space-y-1.5 text-sm">
        {shops.map(({ retailer, blockedUntil }) => (
          <li key={retailer}>
            <span className="font-semibold text-ink-strong">{shopName(retailer)}</span>:{' '}
            {blockedUntil === 'unknown'
              ? "we can't tell if it has turned PricePilot away. The server's PowerShell window says why."
              : `until ${formatDayTime(blockedUntil!)}.`}
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Every product being compared, and a box to add another. */
export function ProductList({
  client,
  removed,
  returning,
  onOpen,
  onCount,
}: {
  client: LiveClient;
  /** The name of a product just removed. */
  removed: string | null;
  /** Coming back from a product, so the button that was pressed has gone. */
  returning: boolean;
  onOpen: (id: string) => void;
  onCount: (count: number) => void;
}) {
  const live = useLiveProducts(client);
  const products = live.data;
  const heading = useRef<HTMLHeadingElement>(null);

  // Give keyboard users somewhere to be.
  useEffect(() => {
    if (returning) heading.current?.focus();
  }, [returning]);
  const count = products?.length;
  useEffect(() => {
    if (count !== undefined) onCount(count);
  }, [count, onCount]);

  return (
    <>
      <h2 ref={heading} tabIndex={-1} className="px-1 pt-1 text-lg font-bold text-ink-strong outline-none">
        Products you're comparing
      </h2>
      {removed && <p role="status" className="px-1 text-sm">Removed {removed}.</p>}
      <Failure message={live.failure} onDismiss={live.dismiss} />
      <LiveProblem live={live} loadingLabel="Loading your products" />
      {products && (
        <>
          {products.length > 0 && (
            <Card>
              <RefreshPrices
                className="p-4"
                listings={products.flatMap((p) => p.listings)}
                onRefresh={() => live.run(async (c) => live.set(await c.refreshAll()))}
              />
              <ul className="divide-y divide-line border-t border-line">
                {products.map((p) => <TrackedProductRow key={p.id} view={p} onOpen={() => onOpen(p.id)} />)}
              </ul>
            </Card>
          )}
          <Card className="p-4">
            {products.length === 0 && (
              <div className="mb-4">
                <p className="text-base font-bold text-ink-strong">No products yet</p>
                <p className="mt-1 text-sm">
                  Open a product at a shop and press “Compare with other shops” under This page. Or copy its address and paste it here.
                </p>
              </div>
            )}
            {products.length >= MAX_TRACKED_PRODUCTS ? (
              <p className="text-sm">You're comparing {MAX_TRACKED_PRODUCTS} products, the most PricePilot can. Remove one to add another.</p>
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
          </Card>
          <LeftAlone client={client} />
        </>
      )}
    </>
  );
}
