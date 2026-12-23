import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import type { LiveClient } from '@pricepilot/shared';
import { Card, CardHeader, Notice, ProductDetail, SegmentedControl, Spinner, useAccount, useComparisonHistory, useWatchlist } from '@pricepilot/ui';
import { AccountLink, AccountPanel } from '../components/AccountPanel';
import { AppHeader } from '../components/AppHeader';
import { DemoProductPicker } from '../components/DemoProductPicker';
import { OtherShops } from '../components/OtherShops';
import { PagePanel } from '../components/PagePanel';
import { RefreshFailed } from '../components/RefreshFailed';
import { SettingsPanel } from '../components/SettingsPanel';
import { WatchlistPanel } from '../components/WatchlistPanel';
import { useActiveProduct } from '../hooks/useActiveProduct';
import { usePanelTab, type PanelTab } from '../hooks/usePanelTab';
import { useRefreshSaved } from '../hooks/useRefreshSaved';
import { useSettings } from '../hooks/useSettings';
import { useTabDetection } from '../hooks/useTabDetection';
import { ComparePanel } from '../live/ComparePanel';
import { getProduct, listBrowsableProducts } from '../services/productService';

const Loading = () => (
  <div className="flex justify-center py-10">
    <Spinner />
  </div>
);

/**
 * Chrome side panel: this page, products being compared (or samples), and the watchlist.
 * `client` talks to the local price server. It is never used in demo mode.
 */
export function SidePanel({ client }: { client: LiveClient }) {
  const { dataMode } = useSettings();
  const { detection, loading: detecting } = useTabDetection();
  const { active, loading, setActive } = useActiveProduct();
  const watchlist = useWatchlist();
  const history = useComparisonHistory();
  const refreshFailed = useRefreshSaved(detection);
  const { state: account } = useAccount();
  const [requested, setTab] = usePanelTab();
  const hidden =
    (requested === 'samples' && dataMode === 'live') || (requested === 'compare' && dataMode === 'demo') || (requested === 'account' && account.status === 'unavailable');
  const tab: PanelTab = hidden ? 'page' : requested;

  // Live mode: how many products are being compared, and which one is open in full.
  const live = dataMode === 'live';
  const [count, setCount] = useState<number | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const page = detection?.status === 'product' ? detection.product : null;
  // The other screens count for themselves. This is only for the number on the tab.
  const needsCount = live && !detecting && count === null && tab !== 'compare' && !(tab === 'page' && page);
  useEffect(() => {
    if (!needsCount) return;
    let wanted = true;
    client.listProducts().then((list) => wanted && setCount(list.length), () => {});
    return () => {
      wanted = false;
    };
  }, [needsCount, client]);

  const result = useMemo(() => (active ? getProduct(active.productId, dataMode, { context: 'page' }) : null), [active, dataMode]);
  const view = result?.status === 'ok' ? result.view : null;

  useEffect(() => {
    // Not worth interrupting anyone for if it fails.
    if (tab === 'samples' && view) history.record(view.product.id).catch(() => {});
  }, [tab, view?.product.id]);

  const tabs: { value: PanelTab; label: string }[] = [
    { value: 'page', label: 'This page' },
    live ? { value: 'compare', label: `Compare${count ? ` (${count})` : ''}` } : { value: 'samples', label: 'Samples' },
    { value: 'watchlist', label: `Watchlist${watchlist.items.length ? ` (${watchlist.items.length})` : ''}` },
  ];

  const openSample = (id: string) => {
    void setActive(id);
    setTab('samples');
  };

  const openCompared = (id: string) => {
    setSelected(id);
    setTab('compare');
  };
  const changeTab = (next: PanelTab) => {
    // Pressing Compare again goes back to the whole list.
    if (next === 'compare' && tab === 'compare') setSelected(null);
    setTab(next);
  };

  return (
    <div className="flex min-h-screen flex-col bg-canvas">
      <AppHeader mode={dataMode} onSettings={() => setTab('settings')} action={<AccountLink onOpen={() => setTab('account')} />} />
      <div className="bg-surface px-4 pt-1">
        <SegmentedControl ariaLabel="Section" size="md" options={tabs} value={tab} onChange={changeTab} />
      </div>

      <main className="flex-1 space-y-3 p-3">
        {refreshFailed && (tab === 'page' || tab === 'watchlist') && <RefreshFailed />}
        {tab === 'account' ? (
          <AccountPanel />
        ) : tab === 'settings' ? (
          <SettingsPanel mode={dataMode} client={client} />
        ) : tab === 'compare' ? (
          <ComparePanel client={client} page={page} selected={selected} onSelect={setSelected} onCount={setCount} />
        ) : tab === 'watchlist' ? (
          <WatchlistPanel mode={dataMode} onOpen={openSample} />
        ) : tab === 'page' ? (
          detecting ? <Loading /> : (
            <PagePanel
              detection={detection}
              mode={dataMode}
              withTarget
              compare={live ? (p) => <OtherShops page={p} client={client} onOpen={openCompared} onCount={setCount} /> : undefined}
              onOpenSample={(p) => openSample(p.id)}
            />
          )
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
            <ProductDetail view={view} />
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
