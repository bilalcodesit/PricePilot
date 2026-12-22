import { Trash2 } from 'lucide-react';
import { formatMoney, formatRelativeTime } from '@pricepilot/shared';
import { Button, Card, DealScorePill, Spinner, useComparisonHistory } from '@pricepilot/ui';
import { PageBody, PageHeader } from '../components/Layout';
import { NothingSaved } from '../components/NothingSaved';
import { ProductCell, UnavailableProductCell } from '../components/ProductCell';
import { useSave } from '../components/saving';
import { useProductRows } from '../hooks/useProducts';

export function HistoryPage() {
  const history = useComparisonHistory();
  const save = useSave();
  const rows = useProductRows(history.records.map((r) => r.productId));

  return (
    <>
      <PageHeader
        title="Comparison history"
        description="Products you've recently compared."
        action={
          history.records.length > 0 && (
            <Button variant="secondary" size="sm" leadingIcon={<Trash2 />} onClick={() => void save(history.clear)}>
              Clear history
            </Button>
          )
        }
      />
      <PageBody>
        <Card className="overflow-hidden">
          {history.loading ? (
            <div className="flex justify-center py-12">
              <Spinner />
            </div>
          ) : history.records.length === 0 ? (
            <NothingSaved title="No comparisons yet" description="Products you view will appear here." />
          ) : (
            <ul className="divide-y divide-line">
              {history.records.map((rec, i) => {
                const view = rows[i]?.view ?? null;
                return (
                  <li key={rec.productId} className="flex flex-wrap items-center gap-4 px-5 py-3.5">
                    <div className="min-w-0 flex-1">
                      {view ? <ProductCell product={view.product} /> : <UnavailableProductCell productId={rec.productId} />}
                    </div>
                    <div className="w-32 text-right">
                      <p className="numerals text-lg leading-tight text-ink-strong">
                        {view?.cheapest ? formatMoney(view.cheapest.comparableAmount) : '—'}
                      </p>
                      <p className="text-xs text-ink-muted">best price now</p>
                    </div>
                    <div className="w-40">{view && <DealScorePill deal={view.dealScore} />}</div>
                    <p className="w-32 text-right text-xs text-ink-muted">{formatRelativeTime(rec.viewedAt)}</p>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </PageBody>
    </>
  );
}
