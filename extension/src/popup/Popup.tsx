import { useEffect, useMemo, useState } from 'react';
import { BookmarkCheck, BookmarkPlus } from 'lucide-react';
import { Button, Card, DealScorePill, Notice, ProductSummary, useComparisonHistory, useWatchlist } from '@pricepilot/ui';
import { AppHeader } from '../components/AppHeader';
import { DemoProductPicker } from '../components/DemoProductPicker';
import { PagePanel } from '../components/PagePanel';
import { RefreshFailed } from '../components/RefreshFailed';
import { useActiveProduct } from '../hooks/useActiveProduct';
import { requestPanelTab, type PanelTab } from '../hooks/usePanelTab';
import { useRefreshSaved } from '../hooks/useRefreshSaved';
import { useSettings } from '../hooks/useSettings';
import { useTabDetection } from '../hooks/useTabDetection';
import { messageOf } from '../services/errors';
import { getProduct, listBrowsableProducts } from '../services/productService';

/** Toolbar popup: the price on this page, or a sample product to explore. */
export function Popup() {
  const { dataMode } = useSettings();
  const { detection, loading: detecting } = useTabDetection();
  const { active, loading, setActive } = useActiveProduct();
  const watchlist = useWatchlist();
  const refreshFailed = useRefreshSaved(detection);
  const history = useComparisonHistory();
  const [error, setError] = useState<string | null>(null);
  const [windowId, setWindowId] = useState<number | null>(null);

  // chrome.sidePanel.open() must run directly in the click handler, so look
  // up the window in advance.
  useEffect(() => {
    chrome.windows
      .getCurrent()
      .then((w) => setWindowId(w.id ?? null))
      .catch(() => setWindowId(null));
  }, []);

  // The page the shopper is on always wins over a sample they opened earlier.
  const samples = dataMode === 'demo' && !detection;
  const view = useMemo(() => {
    const r = samples && active ? getProduct(active.productId, dataMode, { context: 'page' }) : null;
    return r?.status === 'ok' ? r.view : null;
  }, [samples, active, dataMode]);

  useEffect(() => {
    // Not worth interrupting anyone for if it fails.
    if (view) history.record(view.product.id).catch(() => {});
    // record once per product shown
  }, [view?.product.id]);

  function openSidePanel(tab: PanelTab) {
    setError(null);
    if (windowId === null) {
      setError('Could not find the current browser window.');
      return;
    }
    void requestPanelTab(tab);
    chrome.sidePanel
      .open({ windowId })
      .then(() => window.close())
      .catch((err: unknown) => setError(messageOf(err, 'Could not open the side panel.')));
  }

  const saved = view ? !!watchlist.get(view.product.id) : false;

  return (
    <div className="w-[380px] bg-canvas">
      <AppHeader mode={dataMode} />
      <main className="space-y-3 p-3">
        {loading || detecting ? null : view ? (
          <>
            <ProductSummary
              view={view}
              compact
              actions={
                <>
                  <Button size="sm" className="flex-1" onClick={() => openSidePanel('samples')}>
                    Full analysis
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    leadingIcon={saved ? <BookmarkCheck /> : <BookmarkPlus />}
                    onClick={() =>
                      void (saved ? watchlist.remove(view.product.id) : watchlist.add(view.product.id)).catch((e: unknown) =>
                        setError(messageOf(e, 'Could not update watchlist.')),
                      )
                    }
                  >
                    {saved ? 'Saved' : 'Save'}
                  </Button>
                </>
              }
            />
            <div className="flex items-baseline justify-between px-1">
              <DealScorePill deal={view.dealScore} />
              <button
                type="button"
                onClick={() => void setActive(null)}
                className="text-xs font-semibold text-ink-strong underline underline-offset-2"
              >
                Choose another product
              </button>
            </div>
          </>
        ) : (
          <>
            <PagePanel
              detection={detection}
              mode={dataMode}
              onOpenSample={(p) => {
                void setActive(p.id);
                openSidePanel('samples');
              }}
            />
            {samples && (
              <Card className="overflow-hidden">
                <h2 className="px-4 pb-2 pt-3 text-sm font-bold text-ink-strong">Or try a sample product</h2>
                <div className="max-h-[230px] overflow-y-auto">
                  <DemoProductPicker products={listBrowsableProducts(dataMode)} onPick={(id) => void setActive(id)} />
                </div>
              </Card>
            )}
            <Button variant="secondary" fullWidth onClick={() => openSidePanel('page')}>
              Keep open beside the page
            </Button>
          </>
        )}
        {refreshFailed && <RefreshFailed />}
        {error && <Notice tone="danger">{error}</Notice>}
      </main>
    </div>
  );
}
