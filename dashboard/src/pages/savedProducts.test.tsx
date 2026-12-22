// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { STORAGE_KEYS, createMemoryStore, normaliseWatchlist, type KeyValueStore } from '@pricepilot/shared';
import { KETTLE, KETTLE_ID, SIGNED_IN, SONY_ID, failingStore, renderApp, saved, storeWith } from '../test/render';

beforeAll(() => {
  // Recharts needs ResizeObserver, which jsdom lacks.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(cleanup);

const kettle = (extra: object = {}) => saved(KETTLE_ID, { detected: KETTLE, ...extra });
const withTarget = (targetPrice: number) => ({ targetPrice, alertActive: true });
const stored = async (store: KeyValueStore) => normaliseWatchlist(await store.get(STORAGE_KEYS.watchlist));
const rowOf = async (name: RegExp, role: 'row' | 'listitem') =>
  (await screen.findByRole('link', { name })).closest(role === 'row' ? 'tr' : 'li') as HTMLElement;

describe('real products on the watchlist', () => {
  it('links to the shop, says where and when the price was seen, and makes no comparison', async () => {
    renderApp('/watchlist', { store: storeWith(kettle()) });
    const row = await rowOf(/acme kettle/i, 'row');
    const link = within(row).getByRole<HTMLAnchorElement>('link', { name: /acme kettle/i });
    expect(link.href).toBe(KETTLE.url);
    expect(link.rel).toContain('noopener');
    expect(row.textContent).toContain('£299.00');
    expect(within(row).getByText('Seen on page')).toBeTruthy();
    expect(within(row).getByText(/currys · last seen 3 hours ago/i)).toBeTruthy();
    expect(within(row).getByText(/nothing to compare with yet/i)).toBeTruthy();
    expect(within(row).queryByTitle(/deal score/i)).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'Best price' })).toBeNull();
  });

  it('leaves catalogue products as they were', async () => {
    renderApp('/watchlist', { store: storeWith(saved(SONY_ID)) });
    const row = await rowOf(/sony/i, 'row');
    expect(within(row).getByTitle(/deal score/i)).toBeTruthy();
    expect(within(row).getByRole('link', { name: 'Set alert' }).getAttribute('href')).toBe(`/products/${SONY_ID}`);
    expect(within(row).queryByText('Seen on page')).toBeNull();
    expect(screen.getByRole('columnheader', { name: 'Best price' })).toBeTruthy();
  });

  it('sets an alert in place, keeping the product details', async () => {
    const { store, user } = renderApp('/watchlist', { store: storeWith(kettle()) });
    await user.click(await screen.findByRole('button', { name: 'Set alert' }));
    await user.type(screen.getByLabelText('New target price'), 'cheap');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText(/enter a valid price/i)).toBeTruthy();
    await user.clear(screen.getByLabelText('New target price'));
    await user.type(screen.getByLabelText('New target price'), '250');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('button', { name: 'Edit' });
    expect((await stored(store))[0]).toMatchObject({ targetPrice: 25000, alertActive: true, detected: { title: KETTLE.title } });
  });

  it('says a reached target is based on the last seen price', async () => {
    renderApp('/watchlist', { store: storeWith(kettle(withTarget(30000))) });
    const row = await rowOf(/acme kettle/i, 'row');
    expect(within(row).getByText('Reached · £300.00')).toBeTruthy();
    expect(within(row).getByText('at the last seen price')).toBeTruthy();
  });
});

describe('real products on Price alerts', () => {
  it('shows the last seen price and lets the target be changed and removed', async () => {
    const { store, user } = renderApp('/alerts', { store: storeWith(kettle(withTarget(30000)), saved(SONY_ID, withTarget(100))) });
    const row = await rowOf(/acme kettle/i, 'listitem');
    expect(within(row).getByText('Last seen price')).toBeTruthy();
    expect(within(row).getByText('Seen on page')).toBeTruthy();
    expect(within(row).getByText('Target reached').parentElement!.textContent).toContain('at the last seen price');
    expect(screen.getByText(/we go by the price you last saw/i)).toBeTruthy();

    const sony = await rowOf(/sony/i, 'listitem');
    expect(within(sony).getByText('Best price now')).toBeTruthy();
    expect(within(sony).queryByText('Seen on page')).toBeNull();

    await user.click(within(row).getByRole('button', { name: 'Edit' }));
    await user.clear(within(row).getByLabelText('New target price'));
    await user.type(within(row).getByLabelText('New target price'), '199.50');
    await user.click(within(row).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect((await stored(store))[0]!.targetPrice).toBe(19950));
    expect(within(row).getByText('Watching')).toBeTruthy();

    await user.click(within(row).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(screen.queryByRole('link', { name: /acme kettle/i })).toBeNull());
    expect((await stored(store)).map((i) => i.targetPrice)).toEqual([null, 100]);
  });

  it('leaves out the note when there are only catalogue products', async () => {
    renderApp('/alerts', { store: storeWith(saved(SONY_ID, withTarget(100))) });
    await rowOf(/sony/i, 'listitem');
    expect(screen.queryByText(/we go by the price you last saw/i)).toBeNull();
  });
});

describe('real products on the overview', () => {
  it('lists them on their own, not among the price movements', async () => {
    renderApp('/', { store: storeWith(kettle(withTarget(30000)), saved(SONY_ID)) });
    const row = await rowOf(/acme kettle/i, 'listitem');
    expect(row.textContent).toMatch(/£299\.00.*Seen on page/);
    expect(row.textContent).toContain('Target £300.00');
    const movers = screen.getByRole('heading', { name: 'Biggest price movements' }).closest('.rounded-card') as HTMLElement;
    expect(within(movers).queryByText(/acme kettle/i)).toBeNull();
    expect(within(movers).getByRole('link', { name: /sony/i })).toBeTruthy();
    expect(screen.getByRole('link', { name: /1\s*at your target, by last seen price/i })).toBeTruthy();
  });

  it("doesn't claim nothing is saved when only real products are", async () => {
    renderApp('/', { store: storeWith(kettle()) });
    await rowOf(/acme kettle/i, 'listitem');
    expect(screen.queryByText('No saved products yet')).toBeNull();
    expect(screen.getByText('No price movements to show yet')).toBeTruthy();
  });
});

describe('when saving fails', () => {
  const MESSAGE = "Couldn't save. Check your connection.";
  const items = () => storeWith(kettle(withTarget(20000)));

  it.each([
    ['removing from the watchlist', '/watchlist', /remove from watchlist/i],
    ['removing an alert', '/alerts', 'Remove'],
    ['saving a product', '/products', 'Save'],
  ])('says so after %s, and can be dismissed', async (_, path, button) => {
    const { user } = renderApp(path, { store: failingStore(items()) });
    await user.click((await screen.findAllByRole('button', { name: button }))[0]!);
    expect((await screen.findByRole('alert')).textContent).toContain(MESSAGE);
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    ['pausing an alert', '/alerts', /alert active/i],
    ['a notification choice', '/settings', /browser notifications/i],
  ])('says so after %s', async (_, path, name) => {
    const { user } = renderApp(path, { store: failingStore(items()) });
    await user.click(await screen.findByRole('switch', { name }));
    expect((await screen.findByRole('alert')).textContent).toContain(MESSAGE);
  });

  it('keeps the target box open with what was typed', async () => {
    const { user } = renderApp('/watchlist', { store: failingStore(items()) });
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const input = screen.getByLabelText<HTMLInputElement>('New target price');
    await user.clear(input);
    await user.type(input, '150');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('alert');
    expect(screen.getByLabelText<HTMLInputElement>('New target price').value).toBe('150');
  });

  it('covers clearing history, and says what failed when a product is only being viewed', async () => {
    const history = createMemoryStore({ [STORAGE_KEYS.comparisonHistory]: [{ productId: SONY_ID, viewedAt: '2026-12-01T00:00:00Z' }] });
    const { user } = renderApp('/history', { store: failingStore(history) });
    await user.click(await screen.findByRole('button', { name: /clear history/i }));
    expect((await screen.findByRole('alert')).textContent).toContain(MESSAGE);

    await user.click(screen.getByRole('link', { name: /sony/i }));
    expect((await screen.findByRole('alert')).textContent).toContain("We couldn't add this to your history. " + MESSAGE);
  });
});

describe("when the account can't be reached", () => {
  const PROBLEM = { status: 'error', message: "We can't reach your account." } as const;

  it('says so quietly and tries again on request', async () => {
    const { account, user } = renderApp('/', { state: SIGNED_IN });
    expect(screen.queryByText(PROBLEM.message)).toBeNull();
    act(() => account.setSync(PROBLEM));
    let finish!: () => void;
    account.refresh = () => {
      account.setSync({ status: 'syncing' });
      return new Promise<void>((r) => (finish = r));
    };
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect((screen.getByRole('button', { name: 'Trying again…' }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => {
      account.setSync({ status: 'idle' });
      finish();
    });
    expect(screen.queryByText(PROBLEM.message)).toBeNull();
  });

  it("doesn't claim an account it couldn't read is empty", async () => {
    const { account } = renderApp('/watchlist', { state: SIGNED_IN });
    expect(await screen.findByText('Your watchlist is empty')).toBeTruthy();
    act(() => account.setSync(PROBLEM));
    expect(screen.queryByText('Your watchlist is empty')).toBeNull();
    expect(screen.getByText(/can't be sure what's saved/i)).toBeTruthy();
  });
});
