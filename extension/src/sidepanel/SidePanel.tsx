import { useEffect, useMemo } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Card, CardHeader, Notice, ProductDetail, SegmentedControl, Spinner, useComparisonHistory, useWatchlist } from '@pricepilot/ui';
import { AppHeader } from '../components/AppHeader';
import { DemoProductPicker } from '../components/DemoProductPicker';
import { PagePanel } from '../components/PagePanel';
import { WatchlistPanel } from '../components/WatchlistPanel';
import { useActiveProduct } from '../hooks/useActiveProduct';
import { usePanelTab, type PanelTab } from '../hooks/usePanelTab';
import { useSettings } from '../hooks/useSettings';
import { useTabDetection } from '../hooks/useTabDetection';
import { getProduct, listBrowsableProducts } from '../services/productService';

const Loading = () => (
  <div className="flex justify-center py-10">
    <Spinner />
  </div>
);

/** Chrome side panel: this page, sample analysis, and the watchlist. */
export function SidePanel() {
  const { dataMode } = useSettings();
  const { detection, loading: detecting } = useTabDetection();
  const { active, loading, setActive } = useActiveProduct();
  const watchlist = useWatchlist();
  const history = useComparisonHistory();
  const [requested, setTab] = usePanelTab();
  const tab: PanelTab = requested === 'samples' && dataMode === 'live' ? 'page' : requested;

  const result = useMemo(() => (active ? getProduct(active.productId, dataMode, { context: 'page' }) : null), [active, dataMode]);
  const view = result?.status === 'ok' ? result.view : null;

  useEffect(() => {
    if (tab === 'samples' && view) void history.record(view.product.id);
  }, [tab, view?.product.id]);

  const tabs: { value: PanelTab; label: string }[] = [
    { value: 'page', label: 'This page' },
    ...(dataMode === 'demo' ? [{ value: 'samples' as const, label: 'Samples' }] : []),
    { value: 'watchlist', label: `Watchlist${watchlist.items.length ? ` (${watchlist.items.length})` : ''}` },
  ];

  const openSample = (id: string) => {
    void setActive(id);
    setTab('samples');
  };

  return (
    <div className="flex min-h-screen flex-col bg-canvas">
      <AppHeader mode={dataMode} />
      <div className="bg-surface px-4 pt-1">
        <SegmentedControl ariaLabel="Section" size="md" options={tabs} value={tab} onChange={setTab} />
      </div>

      <main className="flex-1 space-y-3 p-3">
        {tab === 'watchlist' ? (
          <WatchlistPanel mode={dataMode} onOpen={openSample} />
        ) : tab === 'page' ? (
          detecting ? <Loading /> : <PagePanel detection={detection} mode={dataMode} onOpenSample={(p) => openSample(p.id)} />
        ) : loading ? (
          <Loading />
        ) : view ? (
          <>
            <div className="flex items-center justify-between gap-3 px-1 text-xs">
              <button
                type="button"
                onClick={() => void setActive(null)}
                className="inline-flex items-center gap-1 font-semibold text-ink-strong hover:underline"
              >
                <ArrowLeft className="size-3.5" /> All samples
              </button>
              <span className="text-ink-muted">Made-up prices, for testing</span>
            </div>
            <ProductDetail view={view} layout="narrow" />
          </>
        ) : (
          <>
            {result?.status === 'not_found' && <Notice tone="warning">That product could not be found.</Notice>}
            <Card className="overflow-hidden">
              <CardHeader title="Sample products" description="See how comparisons, price history and scores work, using made-up prices." />
              <div className="mt-3">
                <DemoProductPicker products={listBrowsableProducts(dataMode)} onPick={(id) => void setActive(id)} />
              </div>
            </Card>
          </>
        )}
      </main>
    </div>
  );
}
