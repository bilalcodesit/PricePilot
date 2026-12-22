import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Route, Routes } from 'react-router';
import { Card, EmptyState, StoreProvider } from '@pricepilot/ui';
import './styles.css';
import { Layout, PageBody, PageHeader } from './components/Layout';
import { localStore } from './services/localStore';
import { AlertsPage } from './pages/AlertsPage';
import { DesignSystemPage } from './pages/DesignSystemPage';
import { HistoryPage } from './pages/HistoryPage';
import { OverviewPage } from './pages/OverviewPage';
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

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <StoreProvider store={localStore}>
      <BrowserRouter>
        <Routes>
          <Route path="/design-system" element={<DesignSystemPage />} />
          <Route element={<Layout />}>
            <Route index element={<OverviewPage />} />
            <Route path="products" element={<ProductsPage />} />
            <Route path="products/:productId" element={<ProductPage />} />
            <Route path="watchlist" element={<WatchlistPage />} />
            <Route path="alerts" element={<AlertsPage />} />
            <Route path="history" element={<HistoryPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </StoreProvider>
  </StrictMode>,
);
