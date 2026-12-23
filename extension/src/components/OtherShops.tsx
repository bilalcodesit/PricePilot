import { useEffect, useMemo, type ReactNode } from 'react';
import { MAX_LISTINGS_PER_PRODUCT, RETAILERS, formatMoney, formatRelativeTime, type DetectedProduct, type LiveClient, type LiveProductView } from '@pricepilot/shared';
import { AvailabilityBadge, Button, Card, DataSourceBadge, Notice, RetailerLink, Spinner } from '@pricepilot/ui';
import { useTrackedProducts } from '../hooks/useTrackedProducts';
import { canCompare, compareWithPage, findTracked, type OtherShop } from '../services/comparison';
import { ServerHelp } from '../live/ServerHelp';
import { problemText } from '../live/wording';

const LINK = 'font-semibold text-ink-strong underline underline-offset-2';

function deliveryText(cost: { amount: number } | null): string {
  if (!cost) return 'Delivery unknown';
  return cost.amount === 0 ? 'Free delivery' : `Plus ${formatMoney(cost.amount)} delivery`;
}

function ShopRow({ shop }: { shop: OtherShop }) {
  const { listing, confirmed, stale, best } = shop;
  const { latest, problem, checking } = listing;
  return (
    <li className="border-t border-line py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <RetailerLink href={listing.url} className="text-[15px] font-semibold text-ink-strong hover:underline" title="Open the shop's page">
            {RETAILERS[listing.retailer].name}
          </RetailerLink>
          {latest && (
            <p className="mt-0.5 text-xs text-ink-muted">
              <AvailabilityBadge availability={latest.availability} /> · checked {formatRelativeTime(latest.checkedAt)}
            </p>
          )}
        </div>
        {latest && (
          <div className="shrink-0 text-right">
            <p className={`numerals text-2xl leading-none ${confirmed && !stale ? 'text-ink-strong' : 'text-ink-muted'}`}>
              {formatMoney(latest.price.amount)}
            </p>
            {best && <p className="mt-1 text-xs font-bold text-accent-700">Best other price</p>}
            <p className="mt-0.5 text-xs text-ink-muted">{deliveryText(latest.deliveryCost)}</p>
          </div>
        )}
      </div>
      {latest && !confirmed && <p className="mt-1.5 text-xs">Not confirmed as the same product, so not compared.</p>}
      {latest && confirmed && stale && <p className="mt-1.5 text-xs">More than a day old, so not compared.</p>}
      {checking ? (
        <p className="mt-1.5 text-xs">Checking now. Shops are asked one page at a time, so this can take a minute.</p>
      ) : problem ? (
        <p className="mt-1.5 text-xs">{problemText(listing.retailer, problem)}{latest && ' This is the last price we read.'}</p>
      ) : (
        !latest && <p className="mt-1.5 text-xs">Not checked yet.</p>
      )}
    </li>
  );
}

function Tracked({
  page,
  view,
  busy,
  onRefresh,
  onAddPage,
  onOpen,
}: {
  page: DetectedProduct;
  view: LiveProductView;
  busy: boolean;
  onRefresh: () => void;
  onAddPage: () => void;
  onOpen: () => void;
}) {
  const { own, others, verdict } = compareWithPage(page, view);
  const checking = view.listings.some((l) => l.checking);
  const shop = RETAILERS[page.retailer].name;
  return (
    <>
      {verdict && <p className="mt-2 text-sm font-semibold text-ink-strong">{verdict}</p>}
      {others.length === 0 ? (
        <p className="mt-1 text-sm">Nothing to compare yet. Open this product at another shop to add that page, or paste its address under See details.</p>
      ) : (
        <ul className="mt-3 border-b border-line">
          {others.map((o) => <ShopRow key={o.listing.id} shop={o} />)}
        </ul>
      )}
      <div className="mt-3 flex items-center justify-between gap-3">
        {others.length > 0 && (
          <Button size="sm" variant="secondary" disabled={busy || checking} onClick={onRefresh}>
            {checking ? 'Checking…' : 'Refresh prices'}
          </Button>
        )}
        <button type="button" onClick={onOpen} className={`text-sm ${LINK}`}>
          See details
        </button>
      </div>
      {!own && canCompare(page) && view.listings.length < MAX_LISTINGS_PER_PRODUCT && (
        <div className="mt-3 border-t border-line pt-3">
          <p className="text-sm">You're already comparing this product, but not at {shop}.</p>
          <Button size="sm" className="mt-2" disabled={busy} onClick={onAddPage}>
            {busy ? 'Adding…' : `Add this ${shop} page`}
          </Button>
        </div>
      )}
      {others.length > 0 && <p className="mt-3 text-xs text-ink-muted">Each page is read at most once every 6 hours.</p>}
      {own?.problem?.kind === 'blocked' && (
        <p className="mt-2 text-xs text-ink-muted">
          {problemText(page.retailer, own.problem)} That doesn't affect the {shop} price above, which comes from the page you have open.
        </p>
      )}
    </>
  );
}

/** Live mode, side panel only: what other shops charge for the product on this page. */
export function OtherShops({
  page,
  client,
  onOpen,
  onCount,
}: {
  page: DetectedProduct;
  client: LiveClient;
  /** Show this product under Compare. */
  onOpen: (id: string) => void;
  onCount: (count: number) => void;
}) {
  const { products, notRunning, error, busy, load, act } = useTrackedProducts(client, (list) => findTracked(page, list));
  const view = useMemo(() => products && findTracked(page, products), [page, products]);

  const count = products?.length;
  useEffect(() => {
    if (count !== undefined) onCount(count);
  }, [count, onCount]);

  let body: ReactNode;
  if (notRunning) {
    body = (
      <ServerHelp
        purpose="It's what compares this with other shops."
        note="The price on this page still works without it."
        action={<Button size="sm" variant="secondary" onClick={() => void load()}>Try again</Button>}
      />
    );
  } else {
    body = (
      <>
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-bold text-ink-strong">Other shops</h2>
          {view?.listings.some((l) => l.latest) && <DataSourceBadge source="scraped" />}
        </div>
        {view ? (
          <Tracked
            page={page}
            view={view}
            busy={busy}
            onRefresh={() => void act(() => client.refreshProduct(view.id))}
            onAddPage={() => void act(() => client.addListing(view.id, page.url))}
            onOpen={() => onOpen(view.id)}
          />
        ) : products ? (
          canCompare(page) ? (
            <>
              <p className="mt-1 text-sm">PricePilot isn't comparing this product yet. Start here, then open it at another shop and add that page too.</p>
              <Button fullWidth variant="secondary" className="mt-3" disabled={busy} onClick={() => void act(() => client.addProduct(page.url))}>
                {busy ? 'Adding…' : 'Compare with other shops'}
              </Button>
              {products.length > 0 && (
                <p className="mt-3 text-xs text-ink-muted">
                  Already comparing it from another shop? Open it under Compare and press “Add the open page” instead.
                </p>
              )}
            </>
          ) : (
            <p className="mt-1 text-sm">PricePilot can't compare products from this shop yet.</p>
          )
        ) : (
          !error && <div className="flex justify-center py-4"><Spinner /></div>
        )}
        {error && (
          <Notice tone="danger" className="mt-3">
            {error}{' '}
            <button type="button" onClick={() => void load()} className={LINK}>Try again</button>
          </Notice>
        )}
      </>
    );
  }
  return <Card className="p-4">{body}</Card>;
}
