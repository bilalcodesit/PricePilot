import { useState } from 'react';
import { Link } from 'react-router';
import { Search, Trash2 } from 'lucide-react';
import { formatMoney, formatShortDate, isTargetReached } from '@pricepilot/shared';
import { Badge, Button, buttonClassName, Card, cn, DataSourceBadge, DealScorePill, Spinner, useWatchlist } from '@pricepilot/ui';
import { PageBody, PageHeader } from '../components/Layout';
import { NothingSaved } from '../components/NothingSaved';
import { PriceChange } from '../components/PriceChange';
import { SavedProductCell } from '../components/ProductCell';
import { TargetForm } from '../components/TargetForm';
import { useSave } from '../components/saving';
import { DATA_MODE } from '../config';
import { useSavedRows, type SavedRow } from '../hooks/useProducts';
import { HiddenSamples } from '../live/HiddenSamples';

const LIVE = DATA_MODE === 'live';

/** Real products have no page of their own, so their target is set right here. */
function TargetCell({ row }: { row: SavedRow }) {
  // null until first opened, so focus only returns to the button after the form closes.
  const [editing, setEditing] = useState<boolean | null>(null);
  const { item, isReal } = row;
  const button = (label: string) => (
    <button type="button" autoFocus={editing === false} onClick={() => setEditing(true)} className="text-ink-strong underline underline-offset-2">
      {label}
    </button>
  );

  if (editing) {
    return <TargetForm productId={item.productId} current={item.targetPrice} onClose={() => setEditing(false)} showCancel />;
  }
  if (item.targetPrice === null) {
    return isReal ? (
      button('Set alert')
    ) : (
      <Link to={`/products/${item.productId}`} className="text-ink-strong underline underline-offset-2">
        Set alert
      </Link>
    );
  }
  const target = isTargetReached(item, row.price) ? (
    <Badge tone="success">Reached · {formatMoney(item.targetPrice)}</Badge>
  ) : (
    <span className="tabular">{formatMoney(item.targetPrice)}</span>
  );
  if (!isReal) return target;
  return (
    <>
      <span className="flex items-center gap-2">
        {target}
        <span className="text-xs">{button('Edit')}</span>
      </span>
      {isTargetReached(item, row.price) && <p className="mt-1 text-xs text-ink-muted">at the last seen price</p>}
    </>
  );
}

export function WatchlistPage() {
  const watchlist = useWatchlist();
  const save = useSave();
  const all = useSavedRows(watchlist.items);
  const rows = LIVE ? all.filter((r) => r.isReal) : all;
  // Real products need wider price and target columns. The name gives way, so Remove stays in view.
  const hasReal = rows.some((r) => r.isReal);

  return (
    <>
      <PageHeader title="Watchlist" description={LIVE ? 'Products you saved with the extension, at the price you last saw.' : "Products you're keeping an eye on."} />
      <PageBody>
        <Card className="overflow-x-auto">
          {watchlist.loading ? (
            <div className="flex justify-center py-12">
              <Spinner />
            </div>
          ) : rows.length === 0 ? (
            <NothingSaved
              title="Your watchlist is empty"
              description={
                LIVE
                  ? "Open a product on Currys' website and save it with the PricePilot extension. To compare shops, add it on the Products page instead."
                  : 'Save products from the extension or the Products page to track their prices.'
              }
              action={
                <Link to="/products" className={buttonClassName('secondary', 'sm', 'gap-1.5')}>
                    {LIVE ? 'Go to Products' : <><Search /> Browse products</>}
                  </Link>
              }
            />
          ) : (
            <table className={cn('w-full text-left', hasReal ? 'min-w-[1100px]' : 'min-w-[860px]')}>
              <thead>
                <tr className="border-b border-line text-xs text-ink-muted">
                  <th className="px-5 py-3 font-medium">Product</th>
                  <th className="px-5 py-3 font-medium">{hasReal ? 'Price' : 'Best price'}</th>
                  <th className="px-5 py-3 font-medium">30-day change</th>
                  <th className="px-5 py-3 font-medium">Deal Score</th>
                  <th className="px-5 py-3 font-medium">Target</th>
                  <th className="px-5 py-3 font-medium">Saved</th>
                  <th className="px-5 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((row) => {
                  const { item, view, price } = row;
                  return (
                    <tr key={item.productId}>
                      <td className={cn('px-5 py-3', hasReal && 'w-full max-w-0')}>
                        <SavedProductCell entry={row} />
                      </td>
                      <td className="px-5 py-3">
                        <p className="numerals text-lg leading-tight text-ink-strong">{price ? formatMoney(price) : '—'}</p>
                        {row.isReal && row.source ? (
                          <DataSourceBadge source={row.source} className="mt-1 text-ink-muted" />
                        ) : (
                          <p className="whitespace-nowrap text-xs text-ink-muted">{row.retailerName}</p>
                        )}
                      </td>
                      {row.isReal ? (
                        <td colSpan={2} className="px-5 py-3 text-sm text-ink-muted">
                          {LIVE ? 'Add it on Products to compare shops' : 'Nothing to compare with yet'}
                        </td>
                      ) : (
                        <>
                          <td className="px-5 py-3 text-sm">
                            <PriceChange change={row.change30} />
                          </td>
                          <td className="px-5 py-3">{view && <DealScorePill deal={view.dealScore} />}</td>
                        </>
                      )}
                      <td className="px-5 py-3 text-sm">
                        <TargetCell row={row} />
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-sm text-ink-muted">{formatShortDate(item.addedAt)}</td>
                      <td className="px-5 py-3 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          leadingIcon={<Trash2 />}
                          onClick={() => void save(() => watchlist.remove(item.productId))}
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
        {!watchlist.loading && <HiddenSamples count={all.length - rows.length} />}
      </PageBody>
    </>
  );
}
