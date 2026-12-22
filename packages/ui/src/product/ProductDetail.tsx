import { useEffect, useState } from 'react';
import { BookmarkCheck, BookmarkPlus } from 'lucide-react';
import type { ProductView } from '@pricepilot/shared';
import { Button } from '../components/Button';
import { Notice } from '../components/Feedback';
import { useWatchlist } from '../hooks/store';
import { cn } from '../cn';
import { ComparisonList } from './ComparisonList';
import { DealScoreCard } from './DealScoreCard';
import { PriceAlertForm } from './PriceAlertForm';
import { PriceHistoryChart } from './PriceHistoryChart';
import { ProductSummary } from './ProductSummary';

export interface ProductDetailProps {
  view: ProductView;
  /** narrow = side panel (single column); wide = dashboard (two columns). */
  layout?: 'narrow' | 'wide';
}

/** The complete product view: summary, deal score, comparison, history, alert. */
export function ProductDetail({ view, layout = 'narrow' }: ProductDetailProps) {
  const watchlist = useWatchlist();
  const item = watchlist.get(view.product.id);
  const [error, setError] = useState<string | null>(null);
  const source = view.mode === 'demo' ? 'demo' : 'live';
  const currentBest = view.cheapest?.comparableAmount ?? null;

  useEffect(() => setError(null), [view.product.id]);

  /** Resolves to whether it worked; a failure is shown at the top. */
  async function run(change: () => Promise<void>): Promise<boolean> {
    setError(null);
    try {
      await change();
      return true;
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'Something went wrong. Please try again.');
      return false;
    }
  }

  const saveButton = item ? (
    <Button variant="secondary" size="sm" leadingIcon={<BookmarkCheck />} onClick={() => void run(() => watchlist.remove(view.product.id))}>
      Saved · Remove
    </Button>
  ) : (
    <Button size="sm" leadingIcon={<BookmarkPlus />} onClick={() => void run(() => watchlist.add(view.product.id))}>
      Save to watchlist
    </Button>
  );

  const summary = <ProductSummary view={view} actions={saveButton} />;
  const deal = <DealScoreCard deal={view.dealScore} />;
  const comparison = <ComparisonList offers={view.offers} viewingId={view.viewing?.id ?? null} />;
  const history = (
    <PriceHistoryChart points={view.history.points} source={source} targetPrice={item?.targetPrice ?? null} />
  );
  const alert = (
    <PriceAlertForm
      productId={view.product.id}
      item={item}
      currentPrice={currentBest}
      onSave={(t) => run(() => watchlist.setTarget(view.product.id, t))}
      onClear={() => void run(() => watchlist.setTarget(view.product.id, null))}
    />
  );

  return (
    <div className="space-y-4">
      {error && <Notice tone="danger">{error}</Notice>}
      {layout === 'narrow' ? (
        <>
          {summary}
          {deal}
          {comparison}
          {history}
          {alert}
        </>
      ) : (
        <div className={cn('grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]')}>
          <div className="min-w-0 space-y-4">
            {summary}
            {history}
            {comparison}
          </div>
          <div className="space-y-4">
            {deal}
            {alert}
          </div>
        </div>
      )}
    </div>
  );
}
