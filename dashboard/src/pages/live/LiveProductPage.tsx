import { useRef, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ArrowLeft, ArrowUpRight } from 'lucide-react';
import { MAX_LISTINGS_PER_PRODUCT, formatMoney, isBuyable, type LiveListingView, type LiveProductView, type OfferView } from '@pricepilot/shared';
import { AvailabilityBadge, Card, CardBody, CardHeader, DataSourceBadge, EmptyState, PriceHistoryChart, PriceTicket, RetailerLink } from '@pricepilot/ui';
import { PageBody, PageHeader } from '../../components/Layout';
import { AddPageForm } from '../../live/AddPageForm';
import { ConfirmRemove } from '../../live/ConfirmRemove';
import { LiveProblem } from '../../live/LiveProblem';
import { RefreshPrices } from '../../live/RefreshPrices';
import { useLiveProduct, type Live } from '../../live/useLive';
import { bestPrice, deliveryText, formatDayTime, lastCheckNote, problemText, productName, shopName, unreadReference } from '../../live/wording';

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
    <li className="border-t border-line py-4">
      <div className="flex items-start gap-4">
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
        </div>
        {latest && amount !== undefined && (
          <div className="shrink-0 text-right">
            <p className="numerals text-2xl leading-none text-ink-strong">{formatMoney(amount)}</p>
            {offer?.isCheapest && view.ranked.length > 1 && <p className="mt-1 text-xs font-bold text-accent-700">Cheapest</p>}
            {extra > 0 && <p className="tabular mt-1 text-xs font-semibold text-ink">{formatMoney(extra)} more</p>}
            <p className="mt-1 text-xs text-ink-muted">{deliveryText(latest, !offer || view.beforeDelivery)}</p>
            <DataSourceBadge source={latest.source} className="mt-1.5 text-ink-muted" />
          </div>
        )}
      </div>
    </li>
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
        <Card>
          <CardHeader
            title="Prices compared"
            description={
              view.beforeDelivery
                ? "Compared before delivery, because at least one shop's delivery cost is unknown."
                : 'Compared with delivery included.'
            }
          />
          <ul className="mt-4 px-5">
            {ranked.map((o) => (
              <Listing key={o.id} listing={byId.get(o.id)!} offer={o} view={view} onRemove={onRemove} />
            ))}
          </ul>
        </Card>
      )}
      {unconfirmed.length > 0 && (
        <Card>
          <CardHeader
            title="Not confirmed as the same product"
            description={
              unread
                ? `We match every shop against the first one you added, ${unread}, and we haven't been able to read its page. These prices aren't ranked until we can. If you don't need ${unread}, remove it and we'll match the rest against each other.`
                : "We compare prices only when the barcode, or the brand and part number, match. These don't, so they could be a different version and aren't ranked."
            }
          />
          <ul className="mt-4 px-5">
            {unconfirmed.map((l) => (
              <Listing key={l.id} listing={l} view={view} onRemove={onRemove}>
                <p className="text-ink-muted">Listed as “{l.latest!.title}”</p>
                {l.stale && <p>This price is more than a day old.</p>}
              </Listing>
            ))}
          </ul>
        </Card>
      )}
      {others.length > 0 && (
        <Card>
          <CardHeader title={ranked.length > 0 ? 'Not in the comparison' : 'Shops added'} />
          <ul className="mt-4 px-5">
            {others.map((l) => (
              <Listing key={l.id} listing={l} view={view} onRemove={onRemove}>
                {l.latest && l.stale && <p>This price is more than a day old, so it isn't ranked.</p>}
                {l.latest && !l.stale && l.match === 'unknown' && (
                  <p>Not ranked yet: there's no other page we've read to compare it with.</p>
                )}
              </Listing>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

function History({ view }: { view: LiveProductView }) {
  const [only] = view.history;
  if (view.history.length > 1) return <PriceHistoryChart points={view.history} source="scraped" />;
  return (
    <Card>
      <CardHeader title="Price history" action={only && <DataSourceBadge source="scraped" className="text-ink-muted" />} />
      <EmptyState
        className="pt-2"
        title={only ? 'One day recorded so far' : 'No price history yet'}
        description={
          only
            ? `The lowest confirmed price on ${new Date(`${only.date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })} was ${formatMoney(only.price)}, before delivery. A chart appears once prices have been read on a second day.`
            : 'Each day you refresh, the lowest confirmed price is recorded here. Nothing is recorded on days you don\'t.'
        }
      />
    </Card>
  );
}

function Loaded({ view, live, onRemoved }: { view: LiveProductView; live: Live<LiveProductView>; onRemoved: () => void }) {
  const navigate = useNavigate();
  const best = bestPrice(view);
  const note = best.offer && lastCheckNote(view, best.offer);
  const leave = () => navigate('/products', { state: { removed: productName(view) } });

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 space-y-4">
        <Card className="p-5">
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
                size="lg"
              />
            </>
          ) : (
            <p className="max-w-xl text-lg font-semibold leading-snug text-ink-strong">{best.reason}</p>
          )}
          <RefreshPrices
            className="mt-5"
            listings={view.listings}
            onRefresh={() => live.run(async (c) => live.set(await c.refreshProduct(view.id)))}
          />
        </Card>
        <Listings
          view={view}
          onRemove={(l) =>
            live.run(async (c) => {
              const next = await c.removeListing(view.id, l.id);
              if (!next) return void leave();
              live.set(next);
              onRemoved();
            })
          }
        />
        <History view={view} />
      </div>
      <div className="space-y-4">
        <Card>
          <CardBody>
            {view.listings.length >= MAX_LISTINGS_PER_PRODUCT ? (
              <p className="text-sm text-ink">
                This product has {MAX_LISTINGS_PER_PRODUCT} pages, the most it can have. Remove one to add another.
              </p>
            ) : (
              <AddPageForm
                label="Add another shop's page for this product"
                button="Add shop"
                added="Added. We're checking that page now."
                onAdd={async (url) => live.set(await live.send((c) => c.addListing(view.id, url)))}
              />
            )}
          </CardBody>
        </Card>
        <Card className="px-5 py-3">
          <ConfirmRemove
            label="Remove this product"
            question="Remove this product, its shops and its price history? This can't be undone."
            onConfirm={() =>
              live.run(async (c) => {
                await c.removeProduct(view.id);
                leave();
              })
            }
          />
        </Card>
      </div>
    </div>
  );
}

function LiveProduct({ id }: { id: string }) {
  const live = useLiveProduct(id);
  const heading = useRef<HTMLHeadingElement>(null);
  const missing = live.error?.code === 'not_found';
  const view = missing ? null : live.data;
  return (
    <>
      <PageHeader
        title={view ? productName(view) : missing ? 'Product not found' : 'Product'}
        titleRef={heading}
        action={
          <Link to="/products" className="inline-flex items-center gap-1 text-sm font-medium text-ink-muted hover:text-ink-strong">
            <ArrowLeft className="size-4" /> Products
          </Link>
        }
      />
      <PageBody>
        {missing ? (
          <Card>
            <EmptyState title="PricePilot isn't tracking this product" description="It may have been removed. Your other products are on the Products page." />
          </Card>
        ) : (
          <LiveProblem live={live} loadingLabel="Loading this product" />
        )}
        {view && <Loaded view={view} live={live} onRemoved={() => heading.current?.focus()} />}
      </PageBody>
    </>
  );
}

export function LiveProductPage() {
  const { productId = '' } = useParams();
  return <LiveProduct key={productId} id={productId} />;
}
