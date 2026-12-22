import { Link, Route, Routes } from 'react-router';
import { Card, EmptyState } from '@pricepilot/ui';
import { Layout, PageBody, PageHeader } from './components/Layout';
import { DATA_MODE } from './config';
import { AccountPage } from './pages/AccountPage';
import { AlertsPage } from './pages/AlertsPage';
import { DesignSystemPage } from './pages/DesignSystemPage';
import { HistoryPage } from './pages/HistoryPage';
import { OverviewPage } from './pages/OverviewPage';
import { LiveHistoryPage } from './pages/live/LiveHistoryPage';
import { LiveOverviewPage } from './pages/live/LiveOverviewPage';
import { LiveProductPage } from './pages/live/LiveProductPage';
import { LiveProductsPage } from './pages/live/LiveProductsPage';
import { ProductPage } from './pages/ProductPage';
import { ProductsPage } from './pages/ProductsPage';
import { SettingsPage } from './pages/SettingsPage';
import { WatchlistPage } from './pages/WatchlistPage';

function NotFound() {
  return (
    <>
      <PageHeader title="Page not found" />
      <PageBody>
        <Card>
          <EmptyState
            title="We couldn't find that page"
            action={
              <Link to="/" className="text-sm font-medium text-info-600 hover:underline">
                Back to overview
              </Link>
            }
          />
        </Card>
      </PageBody>
    </>
  );
}

/** Demo and real products have separate screens, so one can never show the other's prices. */
export function App() {
  const live = DATA_MODE === 'live';
  return (
    <Routes>
      <Route path="/design-system" element={<DesignSystemPage />} />
      <Route element={<Layout />}>
        <Route index element={live ? <LiveOverviewPage /> : <OverviewPage />} />
        <Route path="products" element={live ? <LiveProductsPage /> : <ProductsPage />} />
        <Route path="products/:productId" element={live ? <LiveProductPage /> : <ProductPage />} />
        <Route path="watchlist" element={<WatchlistPage />} />
        <Route path="alerts" element={<AlertsPage />} />
        <Route path="history" element={live ? <LiveHistoryPage /> : <HistoryPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="account" element={<AccountPage />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
