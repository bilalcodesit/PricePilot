// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { STORAGE_KEYS, createMemoryStore, normaliseWatchlist, type DetectedProduct, type LiveClient } from '@pricepilot/shared';
import { createFakeAccount } from '@pricepilot/cloud/testing';
import type { AccountState } from '@pricepilot/cloud';
import { AccountProvider, StoreProvider } from '@pricepilot/ui';
import { Popup } from '../popup/Popup';
import { installFakeChrome, kettle } from '../testing/fakeChrome';
import { SidePanel } from './SidePanel';

/** These tests run in demo mode, where using the price server at all is a mistake. */
const NEVER_CALLED = new Proxy({} as LiveClient, { get: () => { throw new Error('demo mode used the price server'); } });
const ID = 'currys-10111111';
let chromeFake: ReturnType<typeof installFakeChrome>;
beforeEach(() => {
  chromeFake = installFakeChrome();
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(cleanup);

const saved = (over: object = {}) => ({
  productId: ID, addedAt: '2026-12-20T10:00:00Z', targetPrice: null, alertActive: false,
  lastNotifiedAt: null, lastNotifiedPrice: null, detected: kettle(), ...over,
});
const SAMPLE = { productId: 'sony-wh-1000xm5-black', addedAt: '2026-12-01T00:00:00Z', targetPrice: null, alertActive: false };

function setup({
  app = <SidePanel client={NEVER_CALLED} />, items = [] as unknown[], page = null as DetectedProduct | null,
  account = { status: 'unavailable' } as AccountState, tab = 'page',
} = {}) {
  const store = createMemoryStore({ [STORAGE_KEYS.watchlist]: items });
  const set = vi.spyOn(store, 'set');
  const api = createFakeAccount(account);
  if (page) void chromeFake.showPage({ status: 'product', product: page });
  void chromeFake.session.set({ panelTab: tab });
  render(
    <AccountProvider account={api}>
      <StoreProvider store={store}>{app}</StoreProvider>
    </AccountProvider>,
  );
  return {
    set, api, user: userEvent.setup(),
    list: async () => normaliseWatchlist(await store.get(STORAGE_KEYS.watchlist)),
    /** Number of writes to the watchlist. */
    writes: () => set.mock.calls.filter(([k]) => k === STORAGE_KEYS.watchlist).length,
    see: (product: DetectedProduct) => act(() => chromeFake.showPage({ status: 'product', product })),
  };
}
const button = (name: RegExp) => screen.findByRole('button', { name });
const settle = () => act(() => new Promise((r) => setTimeout(r, 30)));

describe('saving the product on the page', () => {
  it.each([['popup', <Popup />], ['side panel', <SidePanel client={NEVER_CALLED} />]])('saves and removes it from the %s', async (_n, app) => {
    const { user, list } = setup({ app, page: kettle() });
    await user.click(await button(/save to watchlist/i));
    expect(await button(/saved/i)).toBeTruthy();
    expect(await list()).toMatchObject([{ productId: ID, detected: { price: { amount: 6499 }, source: 'user_observed' } }]);
    await user.click(await button(/saved/i));
    await button(/save to watchlist/i);
    expect(await list()).toEqual([]);
  });

  it('offers no button when there is no product code', async () => {
    setup({ page: kettle({ identifiers: {} }) });
    expect(await screen.findByText(/can't be saved/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /save/i })).toBeNull();
  });

  it('says so when saving fails, and stays unsaved', async () => {
    const { user, set } = setup({ page: kettle() });
    set.mockRejectedValue(new Error('No connection. Try again.'));
    await user.click(await button(/save to watchlist/i));
    expect((await screen.findByRole('alert')).textContent).toBe('No connection. Try again.');
    expect(await button(/save to watchlist/i)).toBeTruthy();
  });

  it('sets a target once saved, only in the side panel', async () => {
    const { user, list } = setup({ page: kettle(), items: [saved()] });
    await user.type(await screen.findByLabelText(/target price/i), '50');
    await user.click(await button(/set alert/i));
    await waitFor(async () => expect((await list())[0]).toMatchObject({ targetPrice: 5000, detected: { title: kettle().title } }));
    expect(screen.getByText(/don't send notifications/)).toBeTruthy();
    cleanup();
    setup({ app: <Popup />, page: kettle(), items: [saved()] });
    await button(/saved/i);
    expect(screen.queryByLabelText(/target price/i)).toBeNull();
  });

  it('never says a target was saved when it was not', async () => {
    const { user, set } = setup({ page: kettle(), items: [saved()] });
    await user.type(await screen.findByLabelText(/target price/i), '50');
    set.mockRejectedValue(new Error('No connection.'));
    await user.click(await button(/set alert/i));
    await screen.findByText('No connection.');
    await settle();
    expect(screen.queryByRole('button', { name: /^saved$/i })).toBeNull();
    expect(await button(/set alert/i)).toBeTruthy();
  });
});

describe('keeping the saved price up to date', () => {
  const later = (over = {}) => kettle({ observedAt: '2026-12-22T10:05:00.000Z', ...over });
  const cheaper = later({ price: { amount: 5499, currency: 'GBP' } });

  it('updates a changed price once, and leaves an unchanged one alone', async () => {
    const t = setup({ items: [saved()], page: later() });
    await button(/saved/i);
    await settle();
    expect(t.writes()).toBe(0);
    await t.see(cheaper);
    await waitFor(async () => expect((await t.list())[0]!.detected!.price.amount).toBe(5499));
    await t.see({ ...cheaper, observedAt: '2026-12-22T10:06:00.000Z' });
    await settle();
    expect(t.writes()).toBe(1);
  });

  it('works while the Watchlist tab is showing', async () => {
    setup({ items: [saved()], page: cheaper, tab: 'watchlist' });
    expect(await screen.findByText('£54.99')).toBeTruthy();
  });

  it('does not write for a product that is not saved', async () => {
    const t = setup({ page: cheaper });
    await button(/save to watchlist/i);
    await settle();
    expect(t.writes()).toBe(0);
  });

  it('tries a failing update once per sighting and says it failed', async () => {
    const t = setup({ items: [saved()], page: later() });
    await button(/saved/i);
    t.set.mockRejectedValue(new Error('offline'));
    await t.see(cheaper);
    expect(await screen.findByText(/couldn't update the saved price/)).toBeTruthy();
    await t.see({ ...cheaper });
    await settle();
    expect(t.writes()).toBe(1);
    t.set.mockRestore();
    await t.see({ ...cheaper, observedAt: '2026-12-22T10:07:00.000Z' });
    await waitFor(() => expect(screen.queryByText(/couldn't update the saved price/)).toBeNull());
    expect((await t.list())[0]!.detected!.price.amount).toBe(5499);
  });
});

describe('watchlist tab', () => {
  it('shows real and sample products, each labelled, and opens each in its own way', async () => {
    const observedAt = new Date(Date.now() - 3 * 3600_000).toISOString();
    const { user } = setup({ tab: 'watchlist', items: [saved({ targetPrice: 7000, alertActive: true, detected: kettle({ observedAt }) }), SAMPLE] });
    const link = await screen.findByRole('link', { name: /bosch/i });
    expect(link.getAttribute('href')).toBe(kettle().url);
    expect(link.getAttribute('target')).toBe('_blank');
    const [real, sample] = screen.getAllByRole('listitem');
    expect(real!.textContent).toMatch(/£64\.99.*Currys.*Seen on page.*3 hours ago.*Target £70\.00 reached/);
    expect(sample!.textContent).toContain('Sample data');
    expect(sample!.textContent).not.toContain('Seen on page');
    await user.click(screen.getByRole('button', { name: /^sony/i }));
    expect(await screen.findByText('Price comparison')).toBeTruthy();
  });

  it('shows a target that has not been reached', async () => {
    setup({ tab: 'watchlist', items: [saved({ targetPrice: 5000, alertActive: true })] });
    expect((await screen.findByText(/target £50\.00/i)).textContent).not.toContain('reached');
  });

  it('keeps the product and says so when removing fails', async () => {
    const { user, set } = setup({ tab: 'watchlist', items: [saved()] });
    set.mockRejectedValue(new Error('No connection.'));
    await user.click(await button(/^remove bosch/i));
    expect((await screen.findByRole('alert')).textContent).toBe('No connection.');
    expect(screen.getByRole('link', { name: /bosch/i })).toBeTruthy();
  });
});

describe('target prices on the watchlist', () => {
  const at = (over = {}) => setup({ tab: 'watchlist', items: [saved({ targetPrice: 5000, alertActive: true, ...over })] });

  it('sets, changes and removes one', async () => {
    const { user, list } = at({ targetPrice: null, alertActive: false });
    await user.click(await button(/^set target$/i));
    await user.type(screen.getByLabelText(/target price for bosch/i), '55{Enter}');
    expect(await screen.findByText(/target £55\.00/i)).toBeTruthy();
    expect(document.activeElement?.textContent).toBe('Edit');
    await user.click(await button(/^edit$/i));
    const box = screen.getByLabelText(/target price for bosch/i);
    await user.clear(box);
    await user.type(box, 'abc{Enter}');
    expect(box.getAttribute('aria-invalid')).toBe('true');
    await user.keyboard('{Escape}');
    expect((await list())[0]).toMatchObject({ targetPrice: 5500, alertActive: true });
    await user.click(await button(/^remove target$/i));
    await button(/^set target$/i);
    expect((await list())[0]).toMatchObject({ targetPrice: null, alertActive: false });
  });

  it('pauses and resumes one', async () => {
    const { user, list } = at();
    await user.click(await button(/^pause$/i));
    expect(await screen.findByText(/target £50\.00 \(paused\)/i)).toBeTruthy();
    expect((await list())[0]!.alertActive).toBe(false);
    await user.click(await button(/^resume$/i));
    await waitFor(async () => expect((await list())[0]!.alertActive).toBe(true));
  });

  it('keeps the form open when saving fails', async () => {
    const { user, set } = at();
    await user.click(await button(/^edit$/i));
    set.mockRejectedValue(new Error('No connection.'));
    await user.type(screen.getByLabelText(/target price for bosch/i), '{Enter}');
    expect((await screen.findByRole('alert')).textContent).toBe('No connection.');
    expect(screen.getByLabelText(/target price for bosch/i)).toBeTruthy();
  });

  it('hides samples in live mode, says so, and keeps them', async () => {
    vi.stubEnv('VITE_PRICEPILOT_MODE', 'live');
    try {
      const { list } = setup({ app: <SidePanel client={{ listProducts: async () => [] } as unknown as LiveClient} />, tab: 'watchlist', items: [saved(), SAMPLE] });
      expect(await screen.findByText("1 sample product saved in demo mode isn't shown here.")).toBeTruthy();
      expect(screen.getAllByRole('listitem')).toHaveLength(1);
      expect(document.body.textContent).not.toMatch(/sony/i);
      expect(await list()).toHaveLength(2);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('settings', () => {
  it('explains the mode, and clears saved data only after asking', async () => {
    await chromeFake.local.set({ watchlist: [saved()] });
    const { user } = setup();
    await user.click(await button(/^settings$/i));
    expect(await screen.findByRole('heading', { name: 'Demo mode' })).toBeTruthy();
    expect(screen.queryByRole('switch')).toBeNull();
    await user.click(await button(/^clear saved data$/i));
    expect(document.activeElement?.textContent).toBe('Keep it');
    await user.keyboard('{Escape}');
    expect(chromeFake.local.data).toHaveProperty('watchlist');
    await user.click(await button(/^clear saved data$/i));
    await user.click(await button(/^yes, remove$/i));
    expect(await screen.findByText(/have been removed/)).toBeTruthy();
    expect(chromeFake.local.data).toEqual({});
  });

  it('does not offer to clear while signed in, as that would take the account copy too', async () => {
    setup({ account: { status: 'signed_in', user: { id: 'u', email: 'a@example.com' }, recovering: false }, tab: 'settings' });
    expect(await screen.findByText(/kept in your account/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /clear/i })).toBeNull();
  });
});

describe('account', () => {
  it('shows nothing when accounts are unavailable, even if the account view was requested', async () => {
    setup({ tab: 'account', page: kettle() });
    expect(await screen.findByText(kettle().title)).toBeTruthy();
    expect(screen.queryByText(/sign in|account/i)).toBeNull();
  });

  it('signs in and out', async () => {
    const { user, api } = setup({ account: { status: 'signed_out' } });
    await user.click(await button(/^sign in$/i));
    expect(await screen.findByText(/no way to create an account or reset a password/i)).toBeTruthy();
    await user.type(screen.getByLabelText('Email'), 'a@example.com');
    await user.type(screen.getByLabelText('Password'), 'long-enough-1{Enter}');
    expect(await screen.findByText('a@example.com')).toBeTruthy();
    await user.click(await button(/sign out/i));
    expect(await screen.findByLabelText('Email')).toBeTruthy();
    expect(api.calls.map(([name]) => name)).toEqual(['signIn', 'signOut']);
  });

  const signedIn: AccountState = { status: 'signed_in', user: { id: 'u', email: 'a@example.com' }, recovering: false };

  it('shows a failed sign-out', async () => {
    const { user, api } = setup({ account: signedIn, tab: 'account' });
    vi.spyOn(api, 'signOut').mockResolvedValue({ ok: false, message: 'Could not sign out.' });
    await user.click(await button(/sign out/i));
    expect((await screen.findByRole('alert')).textContent).toBe('Could not sign out.');
  });

  it('says a new password cannot be chosen here, without a form', async () => {
    setup({ account: { ...signedIn, recovering: true }, tab: 'account' });
    expect(await screen.findByRole('heading', { name: 'Choose a new password' })).toBeTruthy();
    expect(screen.queryByLabelText('Password')).toBeNull();
  });

  it('does not repeat the same problem when a removal fails', async () => {
    const { user, api, set } = setup({ account: signedIn, tab: 'watchlist', items: [saved()] });
    act(() => api.setSync({ status: 'error', message: "Can't reach your account." }));
    set.mockRejectedValue(new Error("Can't reach your account."));
    await user.click(await button(/^remove bosch/i));
    await screen.findByRole('alert');
    expect(screen.getAllByText(/can't reach your account/i)).toHaveLength(1);
  });

  it('forgets a failed removal once the account can be reached again, but not before', async () => {
    const { user, api, set } = setup({ account: signedIn, tab: 'watchlist', items: [saved()] });
    set.mockRejectedValue(new Error("Can't reach your account."));
    await user.click(await button(/^remove bosch/i));
    await screen.findByRole('alert');
    act(() => api.setSync({ status: 'syncing' }));
    act(() => api.setSync({ status: 'error', message: "Can't reach your account." }));
    expect(screen.getByRole('alert')).toBeTruthy();
    act(() => api.setSync({ status: 'syncing' }));
    act(() => api.setSync({ status: 'idle' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows a sync problem with a way to try again, only when signed in', async () => {
    const { user, api } = setup({ account: signedIn, tab: 'watchlist' });
    act(() => api.setSync({ status: 'error', message: "Can't reach your account." }));
    await user.click(await button(/try again/i));
    expect(api.calls).toContainEqual(['refresh']);
    act(() => api.set({ status: 'signed_out' }));
    expect(screen.queryByText(/can't reach your account/i)).toBeNull();
  });
});
