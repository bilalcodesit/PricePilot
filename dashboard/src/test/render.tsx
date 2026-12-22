import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router';
import type { AccountState } from '@pricepilot/cloud';
import { createFakeAccount } from '@pricepilot/cloud/testing';
import { STORAGE_KEYS, createMemoryStore, type DetectedProduct, type KeyValueStore, type LiveClient } from '@pricepilot/shared';
import { AccountProvider, StoreProvider } from '@pricepilot/ui';
import { App } from '../App';
import { LiveClientProvider } from '../live/client';
import { createFakeLiveClient } from './live';

export const SIGNED_IN: AccountState = {
  status: 'signed_in',
  user: { id: 'user-1', email: 'sam@example.com' },
  recovering: false,
};

const HOUR = 3_600_000;

/** A real product read from a Currys page three hours ago, at £299.00. */
export const KETTLE: DetectedProduct = {
  retailer: 'currys',
  url: 'https://www.currys.co.uk/products/acme-kettle-10239123.html',
  title: 'ACME Kettle Pro 1.7L',
  brand: 'ACME',
  identifiers: { retailerSku: '10239123' },
  price: { amount: 29900, currency: 'GBP' },
  availability: 'in_stock',
  confidence: 'high',
  source: 'user_observed',
  observedAt: new Date(Date.now() - 3 * HOUR).toISOString(),
};
export const KETTLE_ID = 'currys-10239123';
export const SONY_ID = 'sony-wh-1000xm5-black';

export const saved = (productId: string, extra: object = {}) => ({
  productId,
  addedAt: '2026-12-01T00:00:00Z',
  targetPrice: null,
  alertActive: false,
  ...extra,
});

export const storeWith = (...items: object[]) => createMemoryStore({ [STORAGE_KEYS.watchlist]: items });

/** A store that reads fine but can't save, as when the connection drops. */
export function failingStore(base: KeyValueStore, message = "Couldn't save. Check your connection."): KeyValueStore {
  return { ...base, set: () => Promise.reject(new Error(message)) };
}

function Address() {
  const { pathname, search, hash } = useLocation();
  return <output data-testid="address">{pathname + search + hash}</output>;
}

/**
 * The whole dashboard at `path`, with an in-memory account and storage. Demo
 * mode, unless the test file starts with
 * `vi.mock('../config', () => ({ DATA_MODE: 'live' }))` (path from that file).
 */
export function renderApp(
  path: string,
  {
    state = { status: 'signed_out' },
    store = createMemoryStore(),
    client = createFakeLiveClient(),
  }: { state?: AccountState; store?: KeyValueStore; client?: LiveClient } = {},
) {
  const account = createFakeAccount(state);
  render(
    <AccountProvider account={account}>
      <StoreProvider store={store}>
        <LiveClientProvider client={client}>
          <MemoryRouter initialEntries={[path]}>
            <App />
            <Address />
          </MemoryRouter>
        </LiveClientProvider>
      </StoreProvider>
    </AccountProvider>,
  );
  return { account, store, user: userEvent.setup() };
}
