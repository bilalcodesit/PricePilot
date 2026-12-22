import { Trash2 } from 'lucide-react';
import { formatMoney, isTargetReached, type DataMode } from '@pricepilot/shared';
import { Badge, Card, DealScorePill, EmptyState, Spinner, useWatchlist } from '@pricepilot/ui';
import { getProduct } from '../services/productService';

/** Compact watchlist for the side panel. */
export function WatchlistPanel({ mode, onOpen }: { mode: DataMode; onOpen: (productId: string) => void }) {
  const watchlist = useWatchlist();

  if (watchlist.loading) {
    return (
      <div className="flex justify-center py-10">
        <Spinner />
      </div>
    );
  }

  if (watchlist.items.length === 0) {
    return (
      <Card>
        <EmptyState
          title="Your watchlist is empty"
          description="Save products to keep an eye on their prices and set alerts."
        />
      </Card>
    );
  }

  return (
    <Card>
      <ul className="divide-y divide-line">
        {watchlist.items.map((item) => {
          const result = getProduct(item.productId, mode);
          const view = result.status === 'ok' ? result.view : null;
          const best = view?.cheapest?.comparableAmount ?? null;
          return (
            <li key={item.productId} className="flex items-center gap-3 px-4 py-3">
              <button
                type="button"
                onClick={() => onOpen(item.productId)}
                className="flex min-w-0 flex-1 items-center gap-3 text-left"
                disabled={!view}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-ink-strong hover:underline">
                    {view?.product.name ?? 'Product unavailable in this mode'}
                  </span>
                  <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-ink-muted">
                    <span className="tabular font-semibold text-ink-strong">{best ? formatMoney(best) : '—'}</span>
                    {view && <DealScorePill deal={view.dealScore} />}
                    {item.targetPrice !== null &&
                      (isTargetReached(item, best) ? (
                        <Badge tone="success">Target reached</Badge>
                      ) : (
                        <span>Target {formatMoney(item.targetPrice)}</span>
                      ))}
                  </span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => void watchlist.remove(item.productId)}
                className="flex size-8 shrink-0 items-center justify-center rounded-control text-gray-400 hover:bg-danger-50 hover:text-danger-700"
                aria-label="Remove from watchlist"
                title="Remove"
              >
                <Trash2 className="size-4" />
              </button>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
