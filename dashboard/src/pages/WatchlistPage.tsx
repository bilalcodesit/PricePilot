import { Link } from 'react-router';
import { Search, Trash2 } from 'lucide-react';
import { formatMoney, formatShortDate, isTargetReached } from '@pricepilot/shared';
import { Badge, Button, buttonClassName, Card, DealScorePill, EmptyState, Spinner, useWatchlist } from '@pricepilot/ui';
import { PageBody, PageHeader } from '../components/Layout';
import { PriceChange } from '../components/PriceChange';
import { ProductCell, UnavailableProductCell } from '../components/ProductCell';
import { useProductRows } from '../hooks/useProducts';

export function WatchlistPage() {
  const watchlist = useWatchlist();
  const rows = useProductRows(watchlist.items.map((i) => i.productId));

  return (
    <>
      <PageHeader title="Watchlist" description="Products you're keeping an eye on." />
      <PageBody>
        <Card className="overflow-x-auto">
          {watchlist.loading ? (
            <div className="flex justify-center py-12">
              <Spinner />
            </div>
          ) : watchlist.items.length === 0 ? (
            <EmptyState
              title="Your watchlist is empty"
              description="Save products from the extension or the Products page to track their prices."
              action={
                <Link to="/products" className={buttonClassName('secondary', 'sm', 'gap-1.5')}>
                    <Search /> Browse products
                  </Link>
              }
            />
          ) : (
            <table className="w-full min-w-[860px] text-left">
              <thead>
                <tr className="border-b border-line text-xs text-ink-muted">
                  <th className="px-5 py-3 font-medium">Product</th>
                  <th className="px-5 py-3 font-medium">Best price</th>
                  <th className="px-5 py-3 font-medium">30-day change</th>
                  <th className="px-5 py-3 font-medium">Deal Score</th>
                  <th className="px-5 py-3 font-medium">Target</th>
                  <th className="px-5 py-3 font-medium">Saved</th>
                  <th className="px-5 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {watchlist.items.map((item) => {
                  const row = rows.find((r) => r.productId === item.productId);
                  const view = row?.view ?? null;
                  const best = view?.cheapest?.comparableAmount ?? null;
                  return (
                    <tr key={item.productId}>
                      <td className="px-5 py-3">
                        {view ? <ProductCell product={view.product} /> : <UnavailableProductCell productId={item.productId} />}
                      </td>
                      <td className="px-5 py-3">
                        <p className="numerals text-lg leading-tight text-ink-strong">{best ? formatMoney(best) : '—'}</p>
                        <p className="whitespace-nowrap text-xs text-ink-muted">{view?.cheapest?.retailerName}</p>
                      </td>
                      <td className="px-5 py-3 text-sm">
                        <PriceChange change={row?.change30 ?? null} />
                      </td>
                      <td className="px-5 py-3">{view && <DealScorePill deal={view.dealScore} />}</td>
                      <td className="px-5 py-3 text-sm">
                        {item.targetPrice === null ? (
                          <Link to={`/products/${item.productId}`} className="text-ink-strong underline underline-offset-2">
                            Set alert
                          </Link>
                        ) : isTargetReached(item, best) ? (
                          <Badge tone="success">Reached · {formatMoney(item.targetPrice)}</Badge>
                        ) : (
                          <span className="tabular">{formatMoney(item.targetPrice)}</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-sm text-ink-muted">{formatShortDate(item.addedAt)}</td>
                      <td className="px-5 py-3 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          leadingIcon={<Trash2 />}
                          onClick={() => void watchlist.remove(item.productId)}
                          aria-label="Remove from watchlist"
                        >
                          Remove
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Card>
      </PageBody>
    </>
  );
}
