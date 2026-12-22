import { Link } from 'react-router';
import { computeHistoryStats, formatMoney, formatShortDate, type LiveProductView } from '@pricepilot/shared';
import { Card, DataSourceBadge, EmptyState } from '@pricepilot/ui';
import { PageBody, PageHeader } from '../../components/Layout';
import { PriceChange } from '../../components/PriceChange';
import { LiveProblem } from '../../live/LiveProblem';
import { useLiveProducts } from '../../live/useLive';
import { productName } from '../../live/wording';

function HistoryRow({ view }: { view: LiveProductView }) {
  const stats = computeHistoryStats(view.history);
  return (
    <li className="flex flex-col gap-x-8 gap-y-2 px-5 py-4 sm:flex-row sm:items-start">
      <div className="min-w-0 flex-1">
        <Link to={`/products/${view.id}`} className="text-[15px] font-semibold leading-snug text-ink-strong hover:underline">
          {productName(view)}
        </Link>
        <p className="mt-0.5 text-xs text-ink-muted">
          {stats
            ? `${stats.count} day${stats.count === 1 ? '' : 's'} recorded, last on ${formatShortDate(stats.lastDate)}`
            : 'No confirmed price recorded yet'}
        </p>
      </div>
      {stats && (
        <div className="sm:w-64 sm:text-right">
          <p className="text-xs text-ink-muted">Lowest, on {formatShortDate(stats.lowestDate)}</p>
          <p className="numerals text-2xl leading-tight text-ink-strong">{formatMoney(stats.lowest)}</p>
          {stats.count > 1 && (
            <p className="text-xs text-ink-muted">
              <PriceChange change={stats} /> since {formatShortDate(stats.firstDate)}
            </p>
          )}
          <DataSourceBadge source="scraped" className="mt-1 text-ink-muted" />
        </div>
      )}
    </li>
  );
}

export function LiveHistoryPage() {
  const live = useLiveProducts();
  return (
    <>
      <PageHeader title="Price history" description="The lowest confirmed price, before delivery, on each day you checked." />
      <PageBody>
        <LiveProblem live={live} loadingLabel="Loading price history" />
        {live.data && (
          <Card>
            {live.data.length === 0 ? (
              <EmptyState
                title="No price history yet"
                description={
                  <>
                    It starts when you{' '}
                    <Link to="/products" className="font-medium text-ink-strong underline underline-offset-2">
                      add a product
                    </Link>
                    .
                  </>
                }
              />
            ) : (
              <ul className="divide-y divide-line">
                {live.data.map((p) => (
                  <HistoryRow key={p.id} view={p} />
                ))}
              </ul>
            )}
          </Card>
        )}
      </PageBody>
    </>
  );
}
