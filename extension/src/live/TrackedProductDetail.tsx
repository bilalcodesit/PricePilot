import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowUpRight } from 'lucide-react';
import {
  MAX_LISTINGS_PER_PRODUCT,
  formatMoney,
  isBuyable,
  type DetectedProduct,
  type LiveClient,
  type LiveListingView,
  type LiveProductView,
  type OfferView,
} from '@pricepilot/shared';
import { AvailabilityBadge, Button, Card, DataSourceBadge, PriceHistoryChart, PriceTicket, RetailerLink } from '@pricepilot/ui';
import { canCompare, isPage } from '../services/comparison';
import { AddPageForm } from './AddPageForm';
import { ConfirmRemove } from './ConfirmRemove';
import { Failure } from './Failure';
import { LiveProblem } from './LiveProblem';
import { RefreshPrices } from './RefreshPrices';
import { TargetPrice } from './TargetPrice';
import { useLiveProduct, type Live } from './useLive';
import { bestPrice, deliveryText, formatDayTime, lastCheckNote, problemText, productName, shopName, unreadReference } from './wording';

type RemoveListing = (listing: LiveListingView) => Promise<boolean>;

function Listing({
  listing,
  offer,
  view,
  children,
  onRemove,
}: {
  listing: LiveListingView;
  /** Its place in the ranking, if it has one. */
  offer?: OfferView;
  view: LiveProductView;
  children?: ReactNode;
  onRemove: RemoveListing;
}) {
  const { latest, problem, retailer } = listing;
  const shop = shopName(retailer);
  const cheapest = view.ranked.find((o) => o.isCheapest);
  const amount = offer && !view.beforeDelivery ? offer.comparableAmount : latest?.price.amount;
  const extra = offer && cheapest && isBuyable(offer.availability) ? offer.comparableAmount - cheapest.comparableAmount : 0;
  return (
    <li className="border-t border-line py-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <RetailerLink
            href={listing.url}
            title={`View at ${shop}`}
            className="group inline-flex items-center gap-1 text-[15px] font-semibold text-ink-strong underline-offset-2 hover:underline"
          >
            {shop}
            <ArrowUpRight className="size-3.5 text-gray-400 group-hover:text-ink-strong" aria-hidden />
          </RetailerLink>
          {latest && (
            <p className="mt-0.5 text-xs text-ink-muted">
              <AvailabilityBadge availability={latest.availability} /> · checked {formatDayTime(latest.checkedAt)}
            </p>
          )}
          {latest && offer && (listing.match === 'gtin' || listing.match === 'mpn') && (
            <p className="mt-0.5 text-xs text-ink-muted">
              {listing.match === 'gtin' ? 'Same product: the barcode matches' : 'Same product: the brand and part number match'}
            </p>
          )}
        </div>
        {latest && amount !== undefined && (
          <div className="max-w-[45%] shrink-0 text-right">
            <p className="numerals text-2xl leading-none text-ink-strong">{formatMoney(amount)}</p>
            {offer?.isCheapest && view.ranked.length > 1 && <p className="mt-1 text-xs font-bold text-accent-700">Cheapest</p>}
            {extra > 0 && <p className="tabular mt-1 text-xs font-semibold text-ink">{formatMoney(extra)} more</p>}
            <p className="mt-1 text-xs text-ink-muted">{deliveryText(latest, !offer || view.beforeDelivery)}</p>
            <DataSourceBadge source={latest.source} className="mt-1.5 text-ink-muted" />
          </div>
        )}
      </div>
      <div className="mt-1.5 space-y-1.5 text-sm text-ink empty:hidden">
        {children}
        {listing.checking ? (
          <p className="font-semibold text-ink-strong">{latest ? 'Checking for a newer price' : 'Waiting to be checked'}</p>
        ) : (
          problem && (
            <p>
              {problemText(retailer, problem)}
              {latest && ' The price shown is from the last check that worked.'}
            </p>
          )
        )}
      </div>
      <div className="mt-1">
        <ConfirmRemove
          label="Remove"
          name={`Remove ${shop}`}
          question={
            view.listings.length === 1
              ? `Remove ${shop}? It's the only shop here, so the product and its price history go too.`
              : `Remove ${shop} from this product?`
          }
          onConfirm={() => onRemove(listing)}
        />
      </div>
    </li>
  );
}

function Group({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <Card className="px-4 pt-4">
      <h3 className="text-base font-bold text-ink-strong">{title}</h3>
      {description && <p className="mt-0.5 text-sm text-ink-muted">{description}</p>}
      <ul className="mt-3">{children}</ul>
    </Card>
  );
}

/** Three groups, so nothing unconfirmed or out of date looks like part of the comparison. */
function Listings({ view, onRemove }: { view: LiveProductView; onRemove: RemoveListing }) {
  const byId = new Map(view.listings.map((l) => [l.id, l]));
  const ranked = view.ranked.filter((o) => byId.has(o.id));
  const rankedIds = new Set(ranked.map((o) => o.id));
  const rest = view.listings.filter((l) => !rankedIds.has(l.id));
  const unconfirmed = rest.filter((l) => l.latest && l.match === 'unconfirmed');
  const others = rest.filter((l) => !unconfirmed.includes(l));
  const unread = unreadReference(view);

  return (
    <>
      {ranked.length > 0 && (
        <Group
          title="Prices compared"
          description={
            view.beforeDelivery
              ? "Compared before delivery, because at least one shop's delivery cost is unknown."
              : 'Compared with delivery included.'
          }
        >
          {ranked.map((o) => <Listing key={o.id} listing={byId.get(o.id)!} offer={o} view={view} onRemove={onRemove} />)}
        </Group>
      )}
      {unconfirmed.length > 0 && (
        <Group
          title="Not confirmed as the same product"
          description={
            unread
              ? `We match every shop against the first one you added, ${unread}, and we haven't been able to read its page. These prices aren't ranked until we can. If you don't need ${unread}, remove it and we'll match the rest against each other.`
              : "We compare prices only when the barcode, or the brand and part number, match. These don't, so they could be a different version and aren't ranked."
          }
        >
          {unconfirmed.map((l) => (
            <Listing key={l.id} listing={l} view={view} onRemove={onRemove}>
              <p className="text-ink-muted">Listed as “{l.latest!.title}”</p>
              {l.stale && <p>This price is more than a day old.</p>}
            </Listing>
          ))}
        </Group>
      )}
      {others.length > 0 && (
        <Group title={ranked.length > 0 ? 'Not in the comparison' : 'Shops added'}>
          {others.map((l) => (
            <Listing key={l.id} listing={l} view={view} onRemove={onRemove}>
              {l.latest && l.stale && <p>This price is more than a day old, so it isn't ranked.</p>}
              {l.latest && !l.stale && l.match === 'unknown' && (
                <p>Not ranked yet: there's no other page we've read to compare it with.</p>
              )}
            </Listing>
          ))}
        </Group>
      )}
    </>
  );
}

function History({ view }: { view: LiveProductView }) {
  const [only] = view.history;
  if (view.history.length > 1) return <PriceHistoryChart points={view.history} source="scraped" />;
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-base font-bold text-ink-strong">Price history</h3>
        {only && <DataSourceBadge source="scraped" className="text-ink-muted" />}
      </div>
      <p className="mt-1 text-sm">
        {only
          ? `The lowest confirmed price on ${new Date(`${only.date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })} was ${formatMoney(only.price)}, before delivery. A chart appears once prices have been read on a second day.`
          : "Nothing recorded yet. Each day prices are checked, the lowest confirmed price is kept here. Nothing is recorded on other days."}
      </p>
    </Card>
  );
}

/** Add another shop: the page that's open, or a pasted address. */
function AddShop({ view, live, page }: { view: LiveProductView; live: Live<LiveProductView>; page: DetectedProduct | null }) {
  const [busy, setBusy] = useState(false);
  if (view.listings.length >= MAX_LISTINGS_PER_PRODUCT) {
    return (
      <Card className="p-4 text-sm">
        This product has {MAX_LISTINGS_PER_PRODUCT} pages, the most it can have. Remove one to add another.
      </Card>
    );
  }
  const add = async (url: string) => live.set(await live.send((c) => c.addListing(view.id, url)));
  const open = page && canCompare(page) && !view.listings.some((l) => isPage(l, page)) ? page : null;

  async function addOpen(url: string) {
    if (busy) return;
    setBusy(true);
    await live.run(async (c) => live.set(await c.addListing(view.id, url)));
    setBusy(false);
  }
  return (
    <Card className="p-4">
      {open && (
        <div className="mb-4 border-b border-line pb-4">
          <p className="text-sm">
            Open now at {shopName(open.retailer)}: <span className="font-semibold text-ink-strong">{open.title}</span>
          </p>
          <Button size="sm" variant="secondary" className="mt-2" aria-disabled={busy} onClick={() => void addOpen(open.url)}>
            {busy ? 'Adding…' : 'Add the open page'}
          </Button>
        </div>
      )}
      <AddPageForm label="Add another shop's page for this product" button="Add shop" added="Added. We're checking that page now." onAdd={add} />
    </Card>
  );
}

function Loaded({
  view,
  live,
  page,
  onBack,
  onRemoved,
}: {
  view: LiveProductView;
  live: Live<LiveProductView>;
  page: DetectedProduct | null;
  onBack: (removed: string | null) => void;
  onRemoved: () => void;
}) {
  const best = bestPrice(view);
  const note = best.offer && lastCheckNote(view, best.offer);
  return (
    <>
      <Card className="p-4">
        {best.offer ? (
          <>
            <p className="mb-2 text-sm font-semibold text-ink-strong">{best.label}</p>
            <PriceTicket
              retailer={best.offer.retailerName}
              price={{ amount: best.amount, currency: 'GBP' }}
              source={best.offer.source}
              availability={best.offer.availability}
              note={
                <>
                  {deliveryText(best.offer, view.beforeDelivery)}
                  <br />
                  Checked {formatDayTime(best.offer.lastVerifiedAt)}
                  {note && <><br />{note}</>}
                </>
              }
            />
          </>
        ) : (
          <p className="font-semibold leading-snug text-ink-strong">{best.reason}</p>
        )}
        <RefreshPrices
          className="mt-4"
          listings={view.listings}
          onRefresh={() => live.run(async (c) => live.set(await c.refreshProduct(view.id)))}
        />
      </Card>
      <TargetPrice view={view} live={live} />
      <Listings
        view={view}
        onRemove={(l) =>
          live.run(async (c) => {
            const next = await c.removeListing(view.id, l.id);
            if (!next) return onBack(productName(view));
            live.set(next);
            onRemoved();
          })
        }
      />
      <AddShop view={view} live={live} page={page} />
      <History view={view} />
      <Card className="px-4 py-3">
        <ConfirmRemove
          label="Remove this product"
          question="Remove this product, its shops and its price history? This can't be undone."
          onConfirm={() =>
            live.run(async (c) => {
              await c.removeProduct(view.id);
              onBack(productName(view));
            })
          }
        />
      </Card>
    </>
  );
}

/** One product in full: best price, every shop and why it does or doesn't count, and price history. */
export function TrackedProductDetail({
  id,
  client,
  page,
  onBack,
}: {
  id: string;
  client: LiveClient;
  page: DetectedProduct | null;
  /** With the product's name if it was removed. */
  onBack: (removed: string | null) => void;
}) {
  const live = useLiveProduct(client, id);
  const heading = useRef<HTMLHeadingElement>(null);
  const missing = live.error?.code === 'not_found';
  const view = missing ? null : live.data;

  // The button that opened this has gone.
  useEffect(() => heading.current?.focus(), []);

  return (
    <>
      <div className="px-1">
        <button type="button" onClick={() => onBack(null)} className="inline-flex items-center gap-1 text-xs font-semibold text-ink-strong hover:underline">
          <ArrowLeft className="size-3.5" aria-hidden /> All products
        </button>
        <h2 ref={heading} tabIndex={-1} className="mt-1.5 text-lg font-bold leading-snug text-ink-strong outline-none">
          {view ? productName(view) : missing ? 'Product not found' : 'Product'}
        </h2>
      </div>
      <Failure message={live.failure} onDismiss={live.dismiss} />
      {missing ? (
        <Card className="p-4 text-sm">PricePilot isn't comparing this product. It may have been removed.</Card>
      ) : (
        <LiveProblem live={live} loadingLabel="Loading this product" />
      )}
      {view && <Loaded view={view} live={live} page={page} onBack={onBack} onRemoved={() => heading.current?.focus()} />}
    </>
  );
}
