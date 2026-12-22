import { Link } from 'react-router';
import { Search } from 'lucide-react';
import { formatMoney, formatRelativeTime, isTargetReached } from '@pricepilot/shared';
import {
  buttonClassName,
  cn,
  Card,
  CardHeader,
  DataSourceBadge,
  DealScorePill,
  EmptyState,
  Spinner,
  useComparisonHistory,
  useWatchlist,
} from '@pricepilot/ui';
import { PageBody, PageHeader } from '../components/Layout';
import { NothingSaved } from '../components/NothingSaved';
import { PriceChange } from '../components/PriceChange';
import { ProductCell, SavedProductCell } from '../components/ProductCell';
import { useProductRows, useSavedRows } from '../hooks/useProducts';

function Figure({ label, value, to }: { label: string; value: number; to: string }) {
  return (
    <Link to={to} className="group flex items-baseline gap-2.5">
      <span className="numerals text-4xl leading-none text-ink-strong">{value}</span>
      <span className="text-sm text-ink group-hover:underline">{label}</span>
    </Link>
  );
}

export function OverviewPage() {
  const watchlist = useWatchlist();
  const history = useComparisonHistory();
  const rows = useSavedRows(watchlist.items);
  const recent = useProductRows(history.records.slice(0, 5).map((r) => r.productId));

  const activeAlerts = watchlist.items.filter((i) => i.alertActive).length;
  const reached = rows.filter((r) => isTargetReached(r.item, r.price));
  const drops = rows.filter((r) => r.change30 && r.change30.change < 0).length;
  const movers = [...rows]
    .filter((r) => r.view && r.change30)
    .sort((a, b) => Math.abs(b.change30!.changePct) - Math.abs(a.change30!.changePct))
    .slice(0, 5);
  const real = rows.filter((r) => r.isReal).slice(0, 5);

  return (
    <>
      <PageHeader title="Overview" />
      <PageBody>
        {watchlist.items.length > 0 && (
        <div className="flex flex-wrap gap-x-10 gap-y-4 pb-3">
          <Figure to="/watchlist" value={watchlist.items.length} label={watchlist.items.length === 1 ? 'saved product' : 'saved products'} />
          <Figure to="/watchlist" value={drops} label="cheaper than 30 days ago" />
          <Figure to="/alerts" value={activeAlerts} label={activeAlerts === 1 ? 'price alert on' : 'price alerts on'} />
          <Figure to="/alerts" value={reached.length} label={reached.some((r) => r.isReal) ? 'at your target, by last seen price' : 'at your target price'} />
        </div>
        )}

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0 space-y-4">
            <Card className="overflow-hidden">
              <CardHeader
                title="Biggest price movements"
                description="Change in best price over the last 30 days"
                action={
                  <Link to="/watchlist" className="text-sm font-medium text-ink-strong underline underline-offset-2">
                    View watchlist
                  </Link>
                }
              />
              {watchlist.loading ? (
                <div className="flex justify-center py-12">
                  <Spinner />
                </div>
              ) : movers.length === 0 && rows.length > 0 ? (
                <EmptyState
                  title="No price movements to show yet"
                  description="Your saved products don't have a price history to compare with yet."
                />
              ) : movers.length === 0 ? (
                <NothingSaved
                  title="No saved products yet"
                  description="Save products to follow their prices here."
                  action={
                    <Link to="/products" className={buttonClassName('secondary', 'sm', 'gap-1.5')}>
                      <Search /> Browse products
                    </Link>
                  }
                />
              ) : (
                <ul className="mt-3 divide-y divide-line border-t border-line">
                  {movers.map((r) => (
                    <li key={r.item.productId} className="flex items-center gap-4 px-5 py-3">
                      <div className="min-w-0 flex-1">
                        <ProductCell product={r.view!.product} />
                      </div>
                      <div className="text-right">
                        <p className="numerals text-lg leading-tight text-ink-strong">
                          {r.view!.cheapest ? formatMoney(r.view!.cheapest.comparableAmount) : '—'}
                        </p>
                        <PriceChange change={r.change30} className="text-xs" />
                      </div>
                      <span className="hidden w-32 sm:block">
                        <DealScorePill deal={r.view!.dealScore} />
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            {real.length > 0 && (
              <Card className="overflow-hidden">
                <CardHeader
                  title="Saved from shop pages"
                  description="The price when you last saw it. There's nothing to compare with yet."
                />
                <ul className="mt-3 divide-y divide-line border-t border-line">
                  {real.map((r) => (
                    <li key={r.item.productId} className="flex items-center gap-4 px-5 py-3">
                      <div className="min-w-0 flex-1">
                        <SavedProductCell entry={r} />
                        {r.item.targetPrice !== null && (
                          <p className="tabular mt-0.5 text-xs text-ink-muted">Target {formatMoney(r.item.targetPrice)}</p>
                        )}
                      </div>
                      <div className="text-right">
                        <p className="numerals text-lg leading-tight text-ink-strong">{r.price ? formatMoney(r.price) : '—'}</p>
                        {r.source && <DataSourceBadge source={r.source} className="mt-1 text-ink-muted" />}
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </div>

          <Card className={cn('overflow-hidden', real.length > 0 && 'self-start')}>
            <CardHeader
              title="Recently compared"
              action={
                <Link to="/history" className="text-sm font-medium text-ink-strong underline underline-offset-2">
                  All
                </Link>
              }
            />
            {recent.length === 0 ? (
              <EmptyState title="Nothing compared yet" description="Products you look at appear here." />
            ) : (
              <ul className="mt-3 divide-y divide-line border-t border-line">
                {recent.map((r, i) =>
                  r.view ? (
                    <li key={r.productId} className="px-5 py-3">
                      <ProductCell product={r.view.product} />
                      <p className="mt-1 text-xs text-ink-muted">{formatRelativeTime(history.records[i]!.viewedAt)}</p>
                    </li>
                  ) : null,
                )}
              </ul>
            )}
          </Card>
        </div>
      </PageBody>
    </>
  );
}
