import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addToWatchlist,
  createMemoryStore,
  normaliseComparisonHistory,
  normaliseWatchlist,
  recordComparison,
  refreshDetected,
  removeFromWatchlist,
  setTargetPrice,
  type DetectedProduct,
  type KeyValueStore,
  type WatchlistItem,
} from '@pricepilot/shared';
import { createSyncedStore, type SyncedStore } from './syncedStore';
import { createTestAccount, gate, unreachable } from './testAccount';
import { MESSAGES, RemoteError } from './remote';

const at = (minute: number) => new Date(Date.UTC(2026, 11, 1, 10, minute));
const item = (productId: string, minute = 0, extra: Partial<WatchlistItem> = {}): WatchlistItem => ({
  productId,
  addedAt: at(minute).toISOString(),
  targetPrice: null,
  alertActive: false,
  lastNotifiedAt: null,
  lastNotifiedPrice: null,
  detected: null,
  ...extra,
});
const many = (n: number, prefix = 'p') => Array.from({ length: n }, (_, i) => item(`${prefix}${i}`, i));
const sighting = (observedAt: Date, price = 10000): DetectedProduct => ({
  retailer: 'currys',
  url: 'https://www.currys.co.uk/products/thing-10239123.html',
  title: 'A thing',
  brand: null,
  identifiers: { retailerSku: '10239123' },
  price: { amount: price, currency: 'GBP' },
  availability: 'in_stock',
  confidence: 'high',
  source: 'user_observed',
  observedAt: observedAt.toISOString(),
});

type Account = ReturnType<typeof createTestAccount>;

/** One window. Pass the same `local` twice for a popup and side panel. */
function openWindow(account: Account, user: string | null | undefined, local: KeyValueStore = createMemoryStore()) {
  const onSignedOut = vi.fn();
  const synced = createSyncedStore({ local, remoteFor: account.remoteFor, onSignedOut });
  if (user !== undefined) synced.setUser(user);
  return { synced, local, onSignedOut, store: synced.store };
}

const ids = (list: unknown) => normaliseWatchlist(list).map((i) => i.productId).sort();
const saved = (account: Account, user = 'ann') => [...account.person(user).watchlist.keys()].sort();
const give = (account: Account, user: string, items: WatchlistItem[]) =>
  items.forEach((i) => account.person(user).watchlist.set(i.productId, i));

/** What the app does for every edit. */
async function edit(store: KeyValueStore, change: (l: WatchlistItem[]) => WatchlistItem[]) {
  const current = normaliseWatchlist(await store.get('watchlist'));
  await store.set('watchlist', change(current));
}
const add = (store: KeyValueStore, id: string) => edit(store, (l) => addToWatchlist(l, id, at(30)));
const remove = (store: KeyValueStore, id: string) => edit(store, (l) => removeFromWatchlist(l, id));
const settle = (synced: SyncedStore) => vi.waitFor(() => expect(synced.getSync().status).not.toBe('syncing'));

afterEach(() => vi.useRealTimers());

describe('signed out', () => {
  it('uses this device only', async () => {
    const account = createTestAccount();
    const { store, local } = openWindow(account, null);
    await add(store, 'a');
    expect(ids(await local.get('watchlist'))).toEqual(['a']);
    expect(account.calls).toEqual([]);
  });

  it('keeps both of two edits made at the same moment, even from two windows', async () => {
    const account = createTestAccount();
    const one = openWindow(account, null);
    const two = openWindow(account, null, one.local);
    await Promise.all([add(one.store, 'a'), add(one.store, 'b'), add(two.store, 'c')]);
    expect(ids(await one.local.get('watchlist'))).toEqual(['a', 'b', 'c']);
  });

  it('pairs a slower save with what its caller read, not with a newer reading', async () => {
    vi.stubGlobal('navigator', {}); // no browser locks, so everything happens as fast as it can
    const { store, local } = openWindow(createTestAccount(), null);
    const [first, second] = (await Promise.all([store.get('watchlist'), store.get('watchlist')])).map(normaliseWatchlist);
    const saving = store.set('watchlist', addToWatchlist(first!, 'a', at(1)));
    const third = store.get('watchlist');
    for (let i = 0; i < 200; i++) await Promise.resolve();
    await store.set('watchlist', addToWatchlist(second!, 'b', at(2)));
    await Promise.all([saving, third]);
    expect(ids(await local.get('watchlist'))).toEqual(['a', 'b']);
    vi.unstubAllGlobals();
  });

  it('waits until it knows whether someone is signed in', async () => {
    const account = createTestAccount();
    give(account, 'ann', [item('hers')]);
    const { store, synced, local } = openWindow(account, undefined);
    const got = store.get('watchlist');
    const saving = add(store, 'new');
    synced.setUser('ann');
    expect(ids(await got)).toEqual(['hers']);
    await saving;
    expect(saved(account)).toEqual(['hers', 'new']);
    expect(await local.get('watchlist')).toBeUndefined();
  });

  it('passes other keys straight to the device, signed in or not', async () => {
    const account = createTestAccount();
    const { store, local } = openWindow(account, 'ann');
    const heard = vi.fn();
    store.subscribe('settings', heard);
    await store.set('settings', { mode: 'demo' });
    expect(await local.get('settings')).toEqual({ mode: 'demo' });
    expect(await store.get('settings')).toEqual({ mode: 'demo' });
    expect(heard).toHaveBeenCalledWith({ mode: 'demo' });
  });
});

describe('saving to the account', () => {
  it('sends only what changed', async () => {
    const account = createTestAccount();
    give(account, 'ann', many(5));
    const { store, synced } = openWindow(account, 'ann');
    await store.get('watchlist');
    await synced.refresh();
    account.calls.length = 0;

    await edit(store, (l) => setTargetPrice(l, 'p3', 5000, at(40)));
    const writes = account.calls.filter((c) => !c.method.startsWith('load'));
    expect(writes).toEqual([
      { user: 'ann', method: 'patchItem', args: ['p3', { targetPrice: 5000, alertActive: true }] },
    ]);
    await edit(store, (l) => l);
    expect(account.calls.filter((c) => !c.method.startsWith('load'))).toHaveLength(1);
  });

  it('two devices with out-of-date copies do not undo each other', async () => {
    const account = createTestAccount();
    give(account, 'ann', [item('shared'), item('old')]);
    const laptop = openWindow(account, 'ann');
    const phone = openWindow(account, 'ann');
    await Promise.all([laptop.synced.refresh(), phone.synced.refresh()]);

    await add(laptop.store, 'from-laptop');
    await remove(laptop.store, 'old');
    await edit(laptop.store, (l) => setTargetPrice(l, 'shared', 7000, at(1)));
    await add(phone.store, 'from-phone'); // phone hasn't heard about any of that

    expect(saved(account)).toEqual(['from-laptop', 'from-phone', 'shared']);
    expect(account.person('ann').watchlist.get('shared')!.targetPrice).toBe(7000);
  });

  it("an automatic price update from an old copy doesn't undo an alert set elsewhere", async () => {
    const account = createTestAccount();
    const id = 'currys-10239123';
    give(account, 'ann', [item(id, 0, { detected: sighting(at(0)) })]);
    const phone = openWindow(account, 'ann');
    const laptop = openWindow(account, 'ann');
    await Promise.all([laptop.synced.refresh(), phone.synced.refresh()]);

    await edit(laptop.store, (l) => setTargetPrice(l, id, 8000, at(1)));
    await edit(phone.store, (l) => refreshDetected(l, sighting(at(9), 9900)));
    expect(account.person('ann').watchlist.get(id)).toMatchObject({
      targetPrice: 8000,
      alertActive: true,
      detected: { price: { amount: 9900 } },
    });
  });

  it("a price update doesn't bring back a product removed elsewhere, and the copy catches up", async () => {
    const account = createTestAccount();
    const id = 'currys-10239123';
    give(account, 'ann', [item(id, 0, { detected: sighting(at(0)) })]);
    const { store, synced } = openWindow(account, 'ann');
    await synced.refresh();
    account.person('ann').watchlist.clear();
    await edit(store, (l) => refreshDetected(l, sighting(at(9))));
    expect(saved(account)).toEqual([]);
    expect(ids(await store.get('watchlist'))).toEqual([]);
  });

  it('says so when an alert is set on a product removed elsewhere', async () => {
    const account = createTestAccount();
    give(account, 'ann', [item('gone')]);
    const { store, synced } = openWindow(account, 'ann');
    await synced.refresh();
    account.person('ann').watchlist.clear();
    await expect(edit(store, (l) => setTargetPrice(l, 'gone', 100, at(1)))).rejects.toThrow(/removed on another device/);
    expect(ids(await store.get('watchlist'))).toEqual([]);
  });

  it('keeps every one of several edits made at once', async () => {
    const account = createTestAccount();
    give(account, 'ann', [item('x'), item('y')]);
    const { store, synced } = openWindow(account, 'ann');
    await synced.refresh();
    account.hooks.before = () => new Promise((r) => setTimeout(r, Math.random() * 5));
    await Promise.all([add(store, 'a'), remove(store, 'x'), add(store, 'b'), remove(store, 'y'), add(store, 'c')]);
    expect(saved(account)).toEqual(['a', 'b', 'c']);
    expect(ids(await store.get('watchlist'))).toEqual(['a', 'b', 'c']);
  });

  it('is not confused by the list being refreshed between reading and saving', async () => {
    const account = createTestAccount();
    give(account, 'ann', [item('x')]);
    const { store, synced } = openWindow(account, 'ann');
    await synced.refresh();
    give(account, 'ann', [item('from-phone', 5)]);

    const list = normaliseWatchlist(await store.get('watchlist'));
    const saving = store.set('watchlist', addToWatchlist(list, 'mine', at(9)));
    await synced.refresh();
    await saving;
    expect(saved(account)).toEqual(['from-phone', 'mine', 'x']);
  });

  it('a slow refresh that started before a save does not wipe it out', async () => {
    const account = createTestAccount();
    give(account, 'ann', [item('x')]);
    const { store, synced } = openWindow(account, 'ann');
    await synced.refresh();
    const slow = gate();
    let held = false;
    account.hooks.after = async (method) => {
      if (method === 'loadWatchlist' && !held) {
        held = true;
        await slow.passed; // read the old list, still on its way back
      }
    };
    const refreshing = synced.refresh();
    await vi.waitFor(() => expect(held).toBe(true));
    await add(store, 'new');
    slow.open();
    await refreshing;
    expect(ids(await store.get('watchlist'))).toEqual(['new', 'x']);
  });

  it('a failed save is reported and leaves the copy as it was', async () => {
    const account = createTestAccount();
    give(account, 'ann', [item('x')]);
    const { store, synced } = openWindow(account, 'ann');
    await synced.refresh();
    account.hooks.before = () => {
      throw unreachable();
    };
    await expect(add(store, 'new')).rejects.toThrow(MESSAGES.unreachable);
    await settle(synced);
    expect(ids(await store.get('watchlist'))).toEqual(['x']);
    expect(synced.getSync()).toEqual({ status: 'error', message: MESSAGES.unreachable });

    account.hooks.before = undefined;
    await add(store, 'new'); // not stuck
    expect(saved(account)).toEqual(['new', 'x']);
  });

  it('a save that worked but lost its answer shows up after checking', async () => {
    const account = createTestAccount();
    const { store, synced } = openWindow(account, 'ann');
    await synced.refresh();
    account.hooks.after = (method) => {
      if (method === 'addItems') throw unreachable();
    };
    await expect(add(store, 'new')).rejects.toThrow();
    await vi.waitFor(async () => expect(ids(await store.get('watchlist'))).toEqual(['new']));
  });

  it('when only part of a save works, the copy shows that part', async () => {
    const account = createTestAccount();
    give(account, 'ann', [item('x'), item('y')]);
    const { store, synced, local } = openWindow(account, 'ann');
    await synced.refresh();
    account.hooks.before = (method) => {
      if (method !== 'removeItems') throw unreachable();
    };
    await expect(edit(store, (l) => addToWatchlist(removeFromWatchlist(l, 'x'), 'new', at(1)))).rejects.toThrow();
    expect(ids(((await local.get('cloud:ann:watchlist')) as { value: unknown }).value)).toEqual(['y']);
  });

  it('uses the usual wording when another device filled the list', async () => {
    const account = createTestAccount();
    const { store, synced } = openWindow(account, 'ann');
    await synced.refresh();
    give(account, 'ann', many(100));
    await expect(add(store, 'one-more')).rejects.toThrow('You can save up to 100 products.');
  });

  it('two windows sharing one device keep both edits, and hear about each other', async () => {
    const account = createTestAccount();
    give(account, 'ann', [item('x')]);
    const popup = openWindow(account, 'ann');
    const panel = openWindow(account, 'ann', popup.local);
    await Promise.all([popup.synced.refresh(), panel.synced.refresh()]);
    const heard = vi.fn();
    panel.store.subscribe('watchlist', heard);
    await Promise.all([add(popup.store, 'a'), remove(panel.store, 'x'), add(panel.store, 'b')]);
    expect(saved(account)).toEqual(['a', 'b']);
    expect(ids(heard.mock.lastCall![0])).toEqual(['a', 'b']);
    expect(ids(await popup.store.get('watchlist'))).toEqual(['a', 'b']);
  });

  it('saves the change even if the copy on this device cannot be updated', async () => {
    const account = createTestAccount();
    const local = createMemoryStore();
    const { store, synced } = openWindow(account, 'ann', local);
    await synced.refresh();
    vi.spyOn(local, 'set').mockRejectedValue(new Error('full'));
    await add(store, 'new');
    expect(saved(account)).toEqual(['new']);
    expect(synced.getSync().status).toBe('error');
  });
});

describe('history and preferences', () => {
  it('adds a view without resending the rest', async () => {
    const account = createTestAccount();
    const { store, synced } = openWindow(account, 'ann');
    await synced.refresh();
    const view = async (id: string, minute: number) =>
      store.set('comparisonHistory', recordComparison(normaliseComparisonHistory(await store.get('comparisonHistory')), id, at(minute)));
    await view('a', 1);
    await view('b', 2);
    await view('a', 3);
    const sent = account.calls.filter((c) => c.method === 'recordViews').map((c) => (c.args[0] as unknown[]).length);
    expect(sent).toEqual([1, 1, 1]);
    expect(((await store.get('comparisonHistory')) as { productId: string }[]).map((r) => r.productId)).toEqual(['a', 'b']);
  });

  it("dropping the oldest of a full history isn't sent as a removal", async () => {
    const account = createTestAccount();
    for (let i = 0; i < 50; i++) account.person('ann').history.set(`p${i}`, { productId: `p${i}`, viewedAt: at(i).toISOString() });
    const { store, synced } = openWindow(account, 'ann');
    await synced.refresh();
    await store.set('comparisonHistory', recordComparison(normaliseComparisonHistory(await store.get('comparisonHistory')), 'new', at(59)));
    expect(account.calls.some((c) => c.method === 'removeViews')).toBe(false);
  });

  it('clearing history clears views from other devices too', async () => {
    const account = createTestAccount();
    const { store, synced } = openWindow(account, 'ann');
    await synced.refresh();
    account.person('ann').history.set('elsewhere', { productId: 'elsewhere', viewedAt: at(1).toISOString() });
    await store.get('comparisonHistory');
    await store.set('comparisonHistory', []);
    expect(account.person('ann').history.size).toBe(0);
  });

  it('saves preferences that were never read first, back and forth', async () => {
    const account = createTestAccount();
    const { store, synced } = openWindow(account, 'ann');
    await synced.refresh();
    await store.set('notificationPrefs', { browser: false, email: true });
    expect(account.person('ann').prefs).toEqual({ browser: false, email: true });
    await store.set('notificationPrefs', { browser: true, email: true });
    expect(account.person('ann').prefs).toEqual({ browser: true, email: true });
    expect(await store.get('notificationPrefs')).toEqual({ browser: true, email: true });
  });
});

describe('working offline', () => {
  it('stops saying the account is out of reach once a save works', async () => {
    const account = createTestAccount();
    give(account, 'ann', [item('a')]);
    const { synced, store } = openWindow(account, 'ann');
    await store.get('watchlist');
    account.hooks.before = () => {
      throw unreachable();
    };
    await expect(add(store, 'b')).rejects.toThrow(MESSAGES.unreachable);
    await vi.waitFor(() => expect(synced.getSync().status).toBe('error'));
    account.hooks.before = undefined;
    await add(store, 'b');
    await vi.waitFor(() => expect(synced.getSync()).toEqual({ status: 'idle' }));
    expect(saved(account)).toEqual(['a', 'b']);
  });

  it('shows the saved copy and says there is a problem, then recovers', async () => {
    const account = createTestAccount();
    give(account, 'ann', [item('x')]);
    const first = openWindow(account, 'ann');
    await first.synced.refresh();
    account.hooks.before = () => {
      throw unreachable();
    };
    const { store, synced } = openWindow(account, 'ann', first.local);
    expect(ids(await store.get('watchlist'))).toEqual(['x']);
    await vi.waitFor(() => expect(synced.getSync()).toEqual({ status: 'error', message: MESSAGES.unreachable }));
    account.hooks.before = undefined;
    await synced.refresh();
    expect(synced.getSync()).toEqual({ status: 'idle' });
  });

  it('does not make screens wait for the account when there is a copy', async () => {
    const account = createTestAccount();
    give(account, 'ann', [item('x')]);
    const first = openWindow(account, 'ann');
    await first.synced.refresh();
    const never = gate();
    account.hooks.before = () => never.passed;
    const { store } = openWindow(account, 'ann', first.local);
    expect(ids(await store.get('watchlist'))).toEqual(['x']);
    never.open();
  });

  it('keeps the same sync object until something changes', async () => {
    const { synced } = openWindow(createTestAccount(), 'ann');
    await synced.refresh();
    const before = synced.getSync();
    const heard = vi.fn();
    synced.onSyncChange(heard);
    expect(synced.getSync()).toBe(before);
    await synced.refresh();
    expect(synced.getSync()).toBe(before);
    expect(heard).toHaveBeenCalledTimes(2); // syncing, idle
  });
});

describe('switching person', () => {
  const contents = (heard: ReturnType<typeof vi.fn>) => heard.mock.calls.flatMap(([v]) => ids(v));

  it('shows screens the right data on signing in and out, and empties the copies', async () => {
    const account = createTestAccount();
    give(account, 'ann', [item('hers')]);
    const { store, synced, local } = openWindow(account, null);
    const heard = vi.fn();
    store.subscribe('watchlist', heard);
    synced.setUser('ann');
    await vi.waitFor(() => expect(ids(heard.mock.lastCall?.[0])).toEqual(['hers']));

    heard.mockClear();
    synced.setUser(null);
    expect(heard).toHaveBeenCalledWith(undefined); // straight away
    await synced.cleaned();
    await vi.waitFor(() => expect(heard.mock.calls.length).toBeGreaterThan(1));
    expect(contents(heard)).toEqual([]);
    expect(ids(await store.get('watchlist'))).toEqual([]);
    for (const key of ['watchlist', 'comparisonHistory', 'notificationPrefs']) {
      expect(await local.get(`cloud:ann:${key}`)).toMatchObject({ value: null });
    }
  });

  it("a slow answer for one person never reaches the next", async () => {
    const account = createTestAccount();
    give(account, 'ann', [item('hers')]);
    give(account, 'bob', [item('his')]);
    const { store, synced, local } = openWindow(account, null);
    const heard = vi.fn();
    store.subscribe('watchlist', heard);
    const slow = gate();
    account.hooks.after = async (_m, user) => {
      if (user === 'ann') await slow.passed;
    };
    synced.setUser('ann');
    const reading = store.get('watchlist');
    await vi.waitFor(() => expect(account.calls.length).toBeGreaterThan(0));
    synced.setUser('bob');
    slow.open();
    expect(ids(await reading)).toEqual(['his']);
    await synced.refresh();
    await synced.cleaned();
    expect(contents(heard)).not.toContain('hers');
    expect(ids(heard.mock.lastCall![0])).toEqual(['his']);
    expect(JSON.stringify(await local.get('cloud:ann:watchlist')) ?? '').not.toContain('hers');
  });

  it("refuses to save one person's edit to another's account", async () => {
    const account = createTestAccount();
    give(account, 'ann', [item('hers')]);
    const { store, synced } = openWindow(account, 'ann');
    await synced.refresh();
    const list = normaliseWatchlist(await store.get('watchlist'));
    synced.setUser('bob');
    await expect(store.set('watchlist', addToWatchlist(list, 'new', at(1)))).rejects.toThrow(/signed in or out/);
    expect(saved(account, 'bob')).toEqual([]);
  });

  it('clears a copy left behind when the last session ended while closed', async () => {
    const account = createTestAccount();
    give(account, 'ann', [item('hers')]);
    const first = openWindow(account, 'ann');
    await first.synced.refresh();
    await first.synced.cleaned();
    const { synced, local } = openWindow(account, null, first.local);
    await synced.cleaned();
    expect(await local.get('cloud:ann:watchlist')).toMatchObject({ value: null });
  });

  it("a fetch still running in another window can't refill an emptied copy", async () => {
    const account = createTestAccount();
    give(account, 'ann', [item('hers')]);
    const panel = openWindow(account, 'ann');
    await panel.synced.refresh();
    const popup = openWindow(account, 'ann', panel.local);
    await popup.synced.refresh();
    const slow = gate();
    let waiting = false;
    account.hooks.after = async (method) => {
      if (method !== 'loadWatchlist') return;
      waiting = true;
      await slow.passed;
    };
    const late = popup.synced.refresh();
    await vi.waitFor(() => expect(waiting).toBe(true));
    panel.synced.setUser(null);
    await panel.synced.cleaned();
    account.hooks.before = () => {
      throw new RemoteError('signed_out', MESSAGES.signedOut);
    };
    slow.open();
    await late;
    expect(await panel.local.get('cloud:ann:watchlist')).toMatchObject({ value: null });
    expect(popup.onSignedOut).toHaveBeenCalled();
  });

  it('empties a copy this window refilled after another window had signed out', async () => {
    const account = createTestAccount();
    give(account, 'ann', [item('hers')]);
    const panel = openWindow(account, 'ann');
    await panel.synced.refresh();
    const popup = openWindow(account, 'ann', panel.local);
    await popup.synced.refresh();
    panel.synced.setUser(null);
    await panel.synced.cleaned();
    await popup.synced.refresh(); // hasn't heard yet, and its session still works
    expect(await panel.local.get('cloud:ann:watchlist')).not.toMatchObject({ value: null });
    popup.synced.setUser(null);
    await popup.synced.cleaned();
    expect(await panel.local.get('cloud:ann:watchlist')).toMatchObject({ value: null });
  });
});

describe('first sign-in', () => {
  const device = (items: WatchlistItem[]) => createMemoryStore({ watchlist: items });

  it("moves this device's products in, with the account winning on conflicts", async () => {
    const account = createTestAccount();
    give(account, 'ann', [item('both', 0, { targetPrice: 100, alertActive: true })]);
    const { store, synced, local } = openWindow(account, 'ann', device([item('both', 5, { targetPrice: 999 }), item('mine', 6)]));
    expect(ids(await store.get('watchlist'))).toEqual(['both', 'mine']);
    await settle(synced);
    expect(account.person('ann').watchlist.get('both')!.targetPrice).toBe(100);
    expect(await local.get('watchlist')).toEqual([]);
  });

  it('keeps everything on the device if the account cannot be reached', async () => {
    const account = createTestAccount();
    account.hooks.before = (m) => {
      if (m === 'addMissingItems') throw unreachable();
    };
    const { synced, local } = openWindow(account, 'ann', device([item('a'), item('b')]));
    await synced.refresh();
    expect(ids(await local.get('watchlist'))).toEqual(['a', 'b']);
    account.hooks.before = undefined;
    await synced.refresh();
    expect(saved(account)).toEqual(['a', 'b']);
    expect(await local.get('watchlist')).toEqual([]);
  });

  it('finishes a move that was interrupted after the account had the products', async () => {
    const account = createTestAccount();
    let adds = 0;
    account.hooks.after = (m) => {
      if (m === 'addMissingItems' && adds++ === 0) throw unreachable();
    };
    const { synced, local } = openWindow(account, 'ann', device([item('a')]));
    await synced.refresh();
    expect(ids(await local.get('watchlist'))).toEqual(['a']);
    await synced.refresh();
    expect(saved(account)).toEqual(['a']);
    expect(await local.get('watchlist')).toEqual([]);
  });

  it('does not bring back a product removed elsewhere if closed just after moving it', async () => {
    const account = createTestAccount();
    const local = device([item('mine')]);
    let loads = 0;
    account.hooks.before = (m) => {
      if (m === 'loadWatchlist' && ++loads === 2) throw unreachable(); // closed before the list was read back
    };
    const first = openWindow(account, 'ann', local);
    await settle(first.synced);
    expect(saved(account)).toEqual(['mine']);
    account.person('ann').watchlist.clear();
    const again = openWindow(account, 'ann', local);
    await again.synced.refresh();
    expect(saved(account)).toEqual([]);
  });

  it('works when two windows do it at once', async () => {
    const account = createTestAccount();
    const local = device(many(20));
    const a = openWindow(account, 'ann', local);
    const b = openWindow(account, 'ann', local);
    await Promise.all([a.synced.refresh(), b.synced.refresh()]);
    expect(account.person('ann').watchlist.size).toBe(20);
    expect(await local.get('watchlist')).toEqual([]);
  });

  it("keeps what doesn't fit on the device, says so, and adds it when there's room", async () => {
    const account = createTestAccount();
    give(account, 'ann', many(98, 'old'));
    const { store, synced, local } = openWindow(account, 'ann', device(many(5, 'new')));
    await synced.refresh();
    expect(account.person('ann').watchlist.size).toBe(100);
    const left = ids(await local.get('watchlist'));
    expect(left).toHaveLength(3);
    expect(saved(account).filter((i) => left.includes(i))).toEqual([]);
    const sync = synced.getSync();
    expect(sync.status === 'error' && sync.message).toMatch(/full \(100 products\), so 3 products/);

    await edit(store, (l) => l.filter((i) => !['old0', 'old1', 'old2'].includes(i.productId)));
    await synced.refresh();
    expect(account.person('ann').watchlist.size).toBe(100);
    expect(await local.get('watchlist')).toEqual([]);
    expect(synced.getSync()).toEqual({ status: 'idle' });
  });

  it("loses nothing if another device takes the space first", async () => {
    const account = createTestAccount();
    give(account, 'ann', many(97, 'old'));
    let raced = false;
    account.hooks.before = (m) => {
      if (m === 'addMissingItems' && !raced) {
        raced = true;
        give(account, 'ann', [item('raced1'), item('raced2')]);
      }
    };
    const { synced, local } = openWindow(account, 'ann', device(many(3, 'new')));
    await synced.refresh();
    const everywhere = new Set([...saved(account), ...ids(await local.get('watchlist'))]);
    expect(account.person('ann').watchlist.size).toBe(100);
    expect(ids(await local.get('watchlist'))).toHaveLength(2);
    expect(['new0', 'new1', 'new2'].every((i) => everywhere.has(i))).toBe(true);
  });

  it('one product the account refuses does not hold back the others', async () => {
    const account = createTestAccount();
    account.hooks.before = (m, _u, [items]) => {
      if (m === 'addMissingItems' && (items as WatchlistItem[]).some((i) => i.productId === 'bad')) {
        throw new RemoteError('refused', MESSAGES.refused);
      }
    };
    const { synced, local } = openWindow(account, 'ann', device([item('ok1'), item('bad'), item('ok2')]));
    await synced.refresh();
    expect(saved(account)).toEqual(['ok1', 'ok2']);
    expect(ids(await local.get('watchlist'))).toEqual(['bad']);
    expect(synced.getSync()).toMatchObject({ status: 'error', message: expect.stringMatching(/1 product .*couldn't be added/) });
  });

  it('signing out halfway leaves the device alone', async () => {
    const account = createTestAccount();
    const { synced, local } = openWindow(account, null, device([item('a')]));
    const slow = gate();
    let waiting = false;
    account.hooks.after = async (m) => {
      if (m !== 'addMissingItems') return;
      waiting = true;
      await slow.passed;
    };
    synced.setUser('ann');
    await vi.waitFor(() => expect(waiting).toBe(true));
    synced.setUser(null);
    slow.open();
    await new Promise((r) => setTimeout(r, 20));
    expect(ids(await local.get('watchlist'))).toEqual(['a']);
  });

  it('moves history, and preferences only if the account has none', async () => {
    const account = createTestAccount();
    const history = [{ productId: 'seen', viewedAt: at(1).toISOString() }];
    const make = () => createMemoryStore({ comparisonHistory: history, notificationPrefs: { browser: false, email: true } });
    const one = openWindow(account, 'ann', make());
    await one.synced.refresh();
    expect([...account.person('ann').history.keys()]).toEqual(['seen']);
    expect(account.person('ann').prefs).toEqual({ browser: false, email: true });
    expect(await one.local.get('comparisonHistory')).toEqual([]);
    expect(await one.local.get('notificationPrefs')).toBeNull();

    account.person('bob').prefs = { browser: true, email: false };
    const two = openWindow(account, 'bob', make());
    expect(await two.store.get('notificationPrefs')).toEqual({ browser: true, email: false });
    expect(account.person('bob').prefs).toEqual({ browser: true, email: false });
  });
});

it("a window stuck on a bad connection doesn't hold up another", async () => {
  const account = createTestAccount();
  give(account, 'ann', [item('x')]);
  const stuck = gate();
  account.hooks.before = () => stuck.passed;
  const one = openWindow(account, 'ann');
  await vi.waitFor(() => expect(account.calls.length).toBe(3));
  account.hooks.before = undefined;
  const two = openWindow(account, 'ann', one.local);
  expect(ids(await two.store.get('watchlist'))).toEqual(['x']);
  stuck.open();
});
