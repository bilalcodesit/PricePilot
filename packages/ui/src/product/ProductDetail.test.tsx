// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  STORAGE_KEYS,
  createMemoryStore,
  getDemoProductView,
  normaliseWatchlist,
  type KeyValueStore,
} from '@pricepilot/shared';
import { StoreProvider } from '../hooks/store';
import { ProductDetail } from './ProductDetail';

beforeAll(() => {
  // Recharts' ResponsiveContainer needs ResizeObserver, which jsdom lacks.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(cleanup);

function setup(productId = 'sony-wh-1000xm5-black', store: KeyValueStore = createMemoryStore()) {
  const view = getDemoProductView(productId, undefined, true)!;
  render(
    <StoreProvider store={store}>
      <ProductDetail view={view} />
    </StoreProvider>,
  );
  return { store, view, user: userEvent.setup() };
}

const stored = async (store: KeyValueStore) => normaliseWatchlist(await store.get(STORAGE_KEYS.watchlist));

describe('ProductDetail', () => {
  it('shows the product, every price labelled as sample data, and a deal score', () => {
    const { view } = setup();
    expect(screen.getByRole('heading', { name: view.product.name })).toBeTruthy();
    expect(screen.getAllByText('Sample data').length).toBeGreaterThanOrEqual(3);
    expect(screen.getByText(view.dealScore.label)).toBeTruthy();
    expect(screen.getByText(/not a prediction of future prices/i)).toBeTruthy();
  });

  it('saves to and removes from the watchlist', async () => {
    const { store, user } = setup();
    await user.click(screen.getByRole('button', { name: /save to watchlist/i }));
    await waitFor(async () => expect((await stored(store)).map((i) => i.productId)).toEqual(['sony-wh-1000xm5-black']));

    await user.click(await screen.findByRole('button', { name: /saved · remove/i }));
    await waitFor(async () => expect(await stored(store)).toEqual([]));
  });

  it('says why when a price alert could not be saved, and never says "Saved"', async () => {
    const store: KeyValueStore = { ...createMemoryStore(), set: () => Promise.reject(new Error('No connection.')) };
    const { user } = setup('sony-wh-1000xm5-black', store);
    await user.type(screen.getByLabelText(/target price in pounds/i), '249.99');
    await user.click(screen.getByRole('button', { name: /set alert/i }));
    expect(await screen.findByText('No connection.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^saved$/i })).toBeNull();
    expect(screen.getByRole('button', { name: /set alert/i })).toBeTruthy();
  });

  it('sets a price alert, which also saves the product', async () => {
    const { store, user } = setup();
    await user.type(screen.getByLabelText(/target price in pounds/i), '249.99');
    await user.click(screen.getByRole('button', { name: /set alert/i }));
    await waitFor(async () =>
      expect((await stored(store))[0]).toMatchObject({ productId: 'sony-wh-1000xm5-black', targetPrice: 24999, alertActive: true }),
    );
  });

  it('rejects an invalid target price with a helpful message and saves nothing', async () => {
    const { store, user } = setup();
    await user.type(screen.getByLabelText(/target price in pounds/i), 'cheap');
    await user.click(screen.getByRole('button', { name: /set alert/i }));
    expect(await screen.findByText(/enter a valid price/i)).toBeTruthy();
    expect(await stored(store)).toEqual([]);
  });

  it('edits and removes an existing alert', async () => {
    const store = createMemoryStore({
      [STORAGE_KEYS.watchlist]: [
        { productId: 'sony-wh-1000xm5-black', addedAt: '2026-12-01T00:00:00Z', targetPrice: 25000, alertActive: true },
      ],
    });
    const { user } = setup('sony-wh-1000xm5-black', store);
    const input = await screen.findByDisplayValue('250.00');
    await user.clear(input);
    await user.type(input, '199');
    await user.click(screen.getByRole('button', { name: /update/i }));
    await waitFor(async () => expect((await stored(store))[0]!.targetPrice).toBe(19900));

    await user.click(screen.getByRole('button', { name: /remove alert/i }));
    await waitFor(async () => expect((await stored(store))[0]).toMatchObject({ targetPrice: null, alertActive: false }));
  });

  it('shows the "tracking recently started" notice for short history', () => {
    setup('bose-quietcomfort-ultra-headphones-black');
    expect(screen.getByText('Price tracking started recently')).toBeTruthy(); // notice title
    expect(screen.getByText(/history carries less weight/i)).toBeTruthy(); // deal score reason
  });

  it('lists every retailer and flags only an in-stock offer as cheapest', () => {
    const { view } = setup('samsung-odyssey-g7-32-ls32bg700');
    const comparison = screen.getByText('Price comparison').closest('div.rounded-card') as HTMLElement;
    for (const o of view.offers) expect(within(comparison).getByText(o.retailerName)).toBeTruthy();
    expect(within(comparison).getAllByText('Cheapest')).toHaveLength(1);
    expect(within(comparison).getByText('Out of stock')).toBeTruthy();
  });

  it('only renders links to supported retailer domains', () => {
    setup();
    const links = screen.getAllByRole('link') as HTMLAnchorElement[];
    expect(links.length).toBeGreaterThan(0);
    for (const a of links) {
      expect(a.href).toMatch(/^https:\/\/www\.(amazon|currys|argos|scan|overclockers)\.co\.uk\//);
      expect(a.rel).toContain('noopener');
    }
  });
});
