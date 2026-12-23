import {
  MAX_WATCHLIST_ITEMS,
  STORAGE_KEYS,
  normaliseComparisonHistory,
  normaliseNotificationPrefs,
  normaliseWatchlist,
  type KeyValueStore,
  type WatchlistItem,
} from '@pricepilot/shared';
import { applyChange, changesBetween, normaliseFor, same, type Change } from './changes';
import { withLock } from './locks';
import { MESSAGES, RemoteError, type Remote } from './remote';
import { SYNCED_KEYS, isSyncedKey, type SyncedKey } from './rows';
import type { SyncState } from './types';

/**
 * Storage that follows the account.
 *
 * Signed out, it's this device's own storage. Signed in, the account is the
 * truth and the device holds a copy, so screens open instantly and still work
 * offline. Every change to a copy goes through `local`, whose change events are
 * what every open screen (in this page or another) listens to.
 */
export interface SyncedStore {
  store: KeyValueStore;
  /** Switch whose data is shown. Null is signed out. Until the first call, reads and writes wait. */
  setUser(userId: string | null): void;
  /** Resolves once copies belonging to anyone else are gone from this device. */
  cleaned(): Promise<void>;
  /** Fetch everything again now. Never rejects: problems show in `getSync`. */
  refresh(): Promise<void>;
  getSync(): SyncState;
  onSyncChange(listener: () => void): () => void;
}

export interface SyncedStoreOptions {
  local: KeyValueStore;
  remoteFor(userId: string): Remote;
  /** The account says this session is no longer valid. */
  onSignedOut?(): void;
}

/** Whose data is showing. Compared by identity, so work left over from an earlier one is recognised. */
interface Scope {
  userId: string | null;
  remote: Remote | null;
  errors: Map<SyncedKey, string>;
  /** Products that are only on this device because they couldn't be added. */
  leftBehind: string | null;
  pulls: Map<SyncedKey, Promise<void>>;
  freshAt: Map<SyncedKey, number>;
}

/** The device's copy of one part of the account. `rev` changes on every write. */
interface Copy {
  rev: string;
  /** Null: emptied by signing out. */
  value: unknown;
}

/** What `get` last returned, and how many callers could still be about to `set`. */
interface Handout {
  scope: Scope;
  value: unknown;
  open: number;
  /** A `set` has used it, so new readers must wait for the result. */
  used: boolean;
  closed: Promise<void>;
  close(): void;
}

interface KeyState {
  queue: Promise<unknown>;
  handout: Handout | null;
  /** The last list a caller here read or saved. */
  last: { scope: Scope; value: unknown } | null;
}

const LAST_USER_KEY = 'cloud:user';
const copyKey = (userId: string, key: SyncedKey) => `cloud:${userId}:${key}`;
const newRev = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

/** Screens read often. Within this time of a fetch, a read doesn't start another. */
const FRESH_MS = 5_000;
const PULL_ATTEMPTS = 3;
const IDLE: SyncState = { status: 'idle' };
const SYNCING: SyncState = { status: 'syncing' };

function asCopy(raw: unknown): Copy | null {
  if (!raw || typeof raw !== 'object') return null;
  const { rev, value } = raw as Partial<Copy>;
  return typeof rev === 'string' ? { rev, value: value ?? null } : null;
}

export function createSyncedStore({ local, remoteFor, onSignedOut }: SyncedStoreOptions): SyncedStore {
  let scope: Scope | null = null; // null until setUser is first called
  let markReady = () => {};
  const ready = new Promise<void>((resolve) => (markReady = resolve));
  let cleaning: Promise<void> = Promise.resolve();

  const subscriptions = new Set<{ key: SyncedKey; listener: (value: unknown) => void; stop: () => void }>();
  const syncListeners = new Set<() => void>();
  let sync: SyncState = IDLE;

  const keys = new Map<SyncedKey, KeyState>();
  const stateOf = (key: SyncedKey): KeyState => {
    let s = keys.get(key);
    if (!s) keys.set(key, (s = { queue: Promise.resolve(), handout: null, last: null }));
    return s;
  };

  // ── Sync state ────────────────────────────────────────────────────────────

  function updateSync() {
    // A problem stays up while trying again, rather than flickering away and back.
    const message = scope && ([...scope.errors.values()][0] ?? scope.leftBehind);
    const next: SyncState = message ? { status: 'error', message } : scope?.pulls.size ? SYNCING : IDLE;
    // React compares by reference, so only replace it when it really changed.
    if (same(next, sync)) return;
    sync = next;
    syncListeners.forEach((l) => l());
  }

  function noteFailure(s: Scope, key: SyncedKey, error: unknown) {
    s.errors.set(key, error instanceof RemoteError ? error.message : "We couldn't update the copy kept on this device.");
    if (error instanceof RemoteError && error.kind === 'signed_out' && s === scope) onSignedOut?.();
  }

  // ── The device's copy ─────────────────────────────────────────────────────
  // Read-then-write on a copy always holds the lock, because the popup and side
  // panel share it.

  const deviceLock = (key: SyncedKey) => `pricepilot:device:${key}`;
  const copyLock = (userId: string, key: SyncedKey) => `pricepilot:copy:${userId}:${key}`;
  const readCopy = async (userId: string, key: SyncedKey) => asCopy(await local.get(copyKey(userId, key)));
  const writeCopy = (userId: string, key: SyncedKey, value: unknown) =>
    local.set(copyKey(userId, key), { rev: newRev(), value } satisfies Copy);

  /**
   * Remove copies left by whoever was signed in before: `leaving` in this
   * window, or the last person noted on this device. Both, because another
   * window may already have noted the sign-out while this one refilled a copy.
   */
  function clean(leaving: string | null) {
    cleaning = cleaning
      .then(() =>
        withLock('pricepilot:last-user', async () => {
          const current = scope?.userId ?? null;
          const last = await local.get(LAST_USER_KEY);
          const people = new Set([last, leaving].filter((id): id is string => typeof id === 'string' && id !== current));
          for (const person of people) {
            for (const key of SYNCED_KEYS) {
              // Emptied rather than deleted: the new `rev` tells a fetch still
              // running in another window that its answer is no longer wanted.
              await withLock(copyLock(person, key), () => writeCopy(person, key, null));
            }
          }
          if ((last ?? null) !== current) await local.set(LAST_USER_KEY, current);
        }),
      )
      .catch(() => {}); // storage blocked, so there's no copy to remove either
  }

  // ── Fetching from the account ─────────────────────────────────────────────

  async function removeFromDevice(key: SyncedKey, keep: (device: unknown) => unknown) {
    await withLock(deviceLock(key), async () => local.set(key, keep(await local.get(key))));
  }

  /**
   * Move products saved while signed out into the account.
   *
   * Nothing is lost if this is interrupted: a product leaves the device only
   * once the account has it, and adding one twice does nothing. Runs on every
   * fetch, so an interrupted move finishes, and products that didn't fit are
   * added when there's room.
   */
  async function moveWatchlist(s: Scope, remote: Remote): Promise<WatchlistItem[]> {
    let account = await remote.loadWatchlist();
    const device = normaliseWatchlist(await local.get(STORAGE_KEYS.watchlist));
    if (device.length === 0) {
      s.leftBehind = null;
      return account;
    }

    const inAccount = () => new Set(account.map((i) => i.productId));
    const missing = device.filter((i) => !inAccount().has(i.productId));
    const fits = missing.slice(0, Math.max(0, MAX_WATCHLIST_ITEMS - account.length));
    let refused = false;
    if (fits.length && s === scope) {
      try {
        await remote.addMissingItems(fits);
        // Straight away: if this window closed first, a later move could put back
        // a product the shopper had since removed elsewhere.
        const moved = new Set(fits.map((i) => i.productId));
        if (s === scope) {
          await removeFromDevice(STORAGE_KEYS.watchlist, (raw) =>
            normaliseWatchlist(raw).filter((i) => !moved.has(i.productId)),
          );
        }
      } catch (e) {
        if (!(e instanceof RemoteError) || (e.kind !== 'refused' && e.kind !== 'limit')) throw e;
        // One bad product, or another device took the last space. Don't let that
        // hold back the rest.
        for (const item of fits) {
          try {
            await remote.addMissingItems([item]);
          } catch (one) {
            if (!(one instanceof RemoteError) || (one.kind !== 'refused' && one.kind !== 'limit')) throw one;
            if (one.kind === 'limit') break;
            refused = true;
          }
        }
      }
      account = await remote.loadWatchlist();
    }
    if (s !== scope) return account; // signed out meanwhile: leave the device alone

    const held = inAccount();
    await removeFromDevice(STORAGE_KEYS.watchlist, (raw) =>
      normaliseWatchlist(raw).filter((i) => !held.has(i.productId)),
    );
    const left = missing.filter((i) => !held.has(i.productId)).length;
    const products = left === 1 ? '1 product' : `${left} products`;
    if (left === 0) s.leftBehind = null;
    else if (refused) s.leftBehind = `${products} saved on this device couldn't be added to your account.`;
    else {
      s.leftBehind =
        `Your account is full (${MAX_WATCHLIST_ITEMS} products), so ${products} saved on this device ` +
        `${left === 1 ? "wasn't" : "weren't"} added. Remove some to make room.`;
    }
    return account;
  }

  async function moveHistory(s: Scope, remote: Remote) {
    const device = normaliseComparisonHistory(await local.get(STORAGE_KEYS.comparisonHistory));
    if (device.length && s === scope) {
      await remote.addMissingViews(device);
      const moved = new Map(device.map((r) => [r.productId, r.viewedAt]));
      if (s === scope) {
        await removeFromDevice(STORAGE_KEYS.comparisonHistory, (raw) =>
          normaliseComparisonHistory(raw).filter((r) => moved.get(r.productId) !== r.viewedAt),
        );
      }
    }
    return remote.loadHistory();
  }

  async function movePrefs(s: Scope, remote: Remote) {
    const device = await local.get(STORAGE_KEYS.notificationPrefs);
    if (device && s === scope) {
      await remote.addMissingPrefs(normaliseNotificationPrefs(device)); // does nothing if the account has some
      if (s === scope) await removeFromDevice(STORAGE_KEYS.notificationPrefs, () => null);
    }
    return normaliseNotificationPrefs(await remote.loadPrefs());
  }

  /** Get the latest from the account, first moving in anything saved while signed out. */
  async function fetchLatest(s: Scope, key: SyncedKey): Promise<unknown> {
    const fetchIt = async (): Promise<unknown> => {
      if (key === STORAGE_KEYS.watchlist) return moveWatchlist(s, s.remote!);
      if (key === STORAGE_KEYS.comparisonHistory) return moveHistory(s, s.remote!);
      return movePrefs(s, s.remote!);
    };
    const device = await local.get(key);
    const toMove = Array.isArray(device) ? device.length > 0 : !!device;
    // Moving is done by one window at a time, or the slower one could put back a
    // product the shopper removed just after the faster one moved it. Ordinary
    // fetches don't queue, so a window with a bad connection can't hold up others.
    return toMove ? withLock(`pricepilot:move:${s.userId}:${key}`, fetchIt) : fetchIt();
  }

  async function doPull(s: Scope, key: SyncedKey) {
    const userId = s.userId!;
    for (let attempt = 0; attempt < PULL_ATTEMPTS && s === scope; attempt++) {
      const before = await readCopy(userId, key);
      const value = await fetchLatest(s, key);
      const done = await withLock(copyLock(userId, key), async () => {
        if (s !== scope) return true; // a late answer for someone who has signed out
        const now = await readCopy(userId, key);
        // A change was saved while we were asking, so this answer may predate it.
        if (now?.rev !== before?.rev) return false;
        if (!now || now.value === null || !same(now.value, value)) await writeCopy(userId, key, value);
        return true;
      });
      if (done) return;
    }
  }

  /** Bring the copy up to date. Never rejects. Callers at the same time share one fetch. */
  function pull(s: Scope, key: SyncedKey): Promise<void> {
    const running = s.pulls.get(key);
    if (running) return running;
    const work = doPull(s, key)
      .then(
        () => {
          s.errors.delete(key);
          s.freshAt.set(key, Date.now());
        },
        (e: unknown) => {
          s.pulls.delete(key);
          noteFailure(s, key, e);
        },
      )
      .finally(() => {
        s.pulls.delete(key);
        updateSync();
      });
    s.pulls.set(key, work);
    updateSync();
    return work;
  }

  // ── Reading and saving ────────────────────────────────────────────────────

  /**
   * The current value, for whoever is signed in by the time it's ready.
   *
   * Deliberately the device's copy, not a fresh fetch, even though the app
   * calls this just before every save. Fetching would make each click wait for
   * the network and fail offline before it began, and still wouldn't be safe:
   * another device can change things in between. Safety comes from `set`
   * sending only what the caller changed, so an out-of-date copy can't undo
   * anything. The account has the final say on limits.
   */
  async function read(key: SyncedKey): Promise<{ scope: Scope; value: unknown }> {
    await ready;
    for (;;) {
      const s = scope!;
      let value: unknown;
      if (s.userId === null) value = await local.get(key);
      else {
        let copy = await readCopy(s.userId, key);
        if (!copy || copy.value === null) {
          await pull(s, key);
          copy = await readCopy(s.userId, key);
        } else if (Date.now() - (s.freshAt.get(key) ?? 0) > FRESH_MS) {
          void pull(s, key);
        }
        value = copy?.value ?? undefined;
      }
      if (s === scope) return { scope: s, value };
    }
  }

  function enqueue<T>(key: SyncedKey, task: () => Promise<T>): Promise<T> {
    const k = stateOf(key);
    const result = k.queue.then(task);
    k.queue = result.catch(() => {});
    return result;
  }

  /*
   * Pairing each `set` with the `get` it was based on.
   *
   * `set` has to know what its caller had read, to tell "the shopper removed
   * this" from "another device added this and the caller hasn't seen it". The
   * app always does `set(key, change(await get(key)))`, so the `set` arrives
   * before the browser moves on to its next task. Until then, everyone reading
   * gets the same value, and a different one isn't given out.
   */
  function handOut(k: KeyState, h: Handout): unknown {
    h.open++;
    setTimeout(() => {
      if (--h.open === 0) h.close();
    }, 0);
    k.last = { scope: h.scope, value: h.value };
    return h.value;
  }

  const shareable = (h: Handout) => h.open > 0 && !h.used && h.scope === scope;

  async function get(key: SyncedKey): Promise<unknown> {
    const k = stateOf(key);
    if (k.handout && shareable(k.handout)) return handOut(k, k.handout);
    return enqueue(key, async () => {
      if (k.handout && shareable(k.handout)) return handOut(k, k.handout);
      if (k.handout?.open) await k.handout.closed;
      const r = await read(key);
      let close = () => {};
      const closed = new Promise<void>((resolve) => (close = resolve));
      k.handout = { ...r, open: 0, used: false, closed, close };
      return handOut(k, k.handout);
    });
  }

  function set(key: SyncedKey, next: unknown): Promise<void> {
    const k = stateOf(key);
    let basis: { scope: Scope; value: unknown } | null = null;
    if (k.handout?.open) {
      k.handout.used = true;
      basis = k.handout;
    } else if (key === STORAGE_KEYS.notificationPrefs) {
      basis = scope && { scope, value: null }; // saved without reading first: send every setting
    } else if (k.last?.scope === scope) {
      basis = k.last;
    }
    const startedIn = basis?.scope ?? scope;

    return enqueue(key, async () => {
      await ready;
      const s = scope!;
      if (startedIn && startedIn !== s) throw new Error('You signed in or out while that was saving. Try again.');
      const base = basis ? basis.value : (await read(key)).value;
      const changes = changesBetween(key, base, next);
      if (s.userId === null) await saveOnDevice(key, changes);
      else for (const change of changes) await saveToAccount(s, key, change);
      if (s === scope) k.last = { scope: s, value: normaliseFor(key, next) };
    });
  }

  async function saveOnDevice(key: SyncedKey, changes: Change[]) {
    if (changes.length === 0) return;
    await withLock(deviceLock(key), async () => {
      const value = changes.reduce((v, change) => applyChange(key, v, change), await local.get(key));
      if (key === STORAGE_KEYS.watchlist && (value as unknown[]).length > MAX_WATCHLIST_ITEMS) {
        throw new Error(MESSAGES.limit); // the popup and side panel both used the last space
      }
      await local.set(key, value);
    });
  }

  async function send(remote: Remote, change: Change): Promise<boolean> {
    switch (change.type) {
      case 'addItems':
        await remote.addItems(change.items);
        return true;
      case 'patchItem':
        return remote.patchItem(change.productId, change.fields);
      case 'removeItems':
        await remote.removeItems(change.productIds);
        return true;
      case 'recordViews':
        await remote.recordViews(change.records);
        return true;
      case 'removeViews':
        await remote.removeViews(change.productIds);
        return true;
      case 'clearHistory':
        await remote.clearHistory();
        return true;
      case 'savePrefs':
        await remote.savePrefs(change.prefs);
        return true;
    }
  }

  /** The account first, then the copy, so the copy never claims something that wasn't saved. */
  async function saveToAccount(s: Scope, key: SyncedKey, change: Change) {
    const userId = s.userId!;
    if (s !== scope) throw new Error(MESSAGES.signedOut);
    let stillSaved: boolean;
    try {
      stillSaved = await send(s.remote!, change);
    } catch (e) {
      if (s === scope) {
        // The connection may have dropped after the account made the change, so check.
        if (e instanceof RemoteError && e.kind === 'signed_out') onSignedOut?.();
        else void pull(s, key);
      }
      throw e instanceof RemoteError ? e : new Error(MESSAGES.refused);
    }

    const happened: Change =
      !stillSaved && change.type === 'patchItem' ? { type: 'removeItems', productIds: [change.productId] } : change;
    let updated = false;
    try {
      updated = await withLock(copyLock(userId, key), async () => {
        if (s !== scope) return true;
        const copy = await readCopy(userId, key);
        if (!copy || copy.value === null) return false;
        await writeCopy(userId, key, applyChange(key, copy.value, happened));
        return true;
      });
    } catch (e) {
      // It is saved, so don't tell the shopper it failed. Only this device's copy is behind.
      noteFailure(s, key, e);
      updateSync();
      return;
    }
    if (!updated) await pull(s, key);
    // The account answered, so an earlier "can't reach your account" may be out of date. Ask again to find out.
    if (s === scope) for (const failed of [...s.errors.keys()]) void pull(s, failed);

    // A newer sighting of a product removed elsewhere can be dropped quietly. A
    // price alert can't: the shopper thinks they have one.
    if (!stillSaved && change.type === 'patchItem' && change.fields.targetPrice != null) {
      throw new Error('That product was removed on another device. Save it again to set an alert.');
    }
  }

  // ── Telling screens about changes ─────────────────────────────────────────

  function listen(sub: { key: SyncedKey; listener: (value: unknown) => void }): () => void {
    const s = scope;
    if (!s) return () => {};
    if (s.userId === null) return local.subscribe(sub.key, (raw) => s === scope && sub.listener(raw));
    return local.subscribe(copyKey(s.userId, sub.key), (raw) => {
      if (s !== scope) return;
      const value = asCopy(raw)?.value ?? undefined;
      sub.listener(value);
      // Emptied by someone else: either another window signed out (asking the
      // account finds that out), or the shopper cleared this browser's data.
      if (value === undefined) void pull(s, sub.key);
    });
  }

  return {
    store: {
      get: (key) => (isSyncedKey(key) ? get(key) : local.get(key)),
      set: (key, value) => (isSyncedKey(key) ? set(key, value) : local.set(key, value)),
      subscribe(key, listener) {
        if (!isSyncedKey(key)) return local.subscribe(key, listener);
        const sub = { key, listener, stop: () => {} };
        sub.stop = listen(sub);
        subscriptions.add(sub);
        return () => {
          subscriptions.delete(sub);
          sub.stop();
        };
      },
    },

    setUser(userId) {
      const previous = scope;
      if (previous && previous.userId === userId) return;
      const s: Scope = {
        userId,
        remote: userId === null ? null : remoteFor(userId),
        errors: new Map(),
        leftBehind: null,
        pulls: new Map(),
        freshAt: new Map(),
      };
      scope = s;
      for (const sub of subscriptions) {
        sub.stop();
        sub.stop = listen(sub);
        // Blank straight away, so the last person's data isn't on screen while the new data loads.
        if (previous?.userId) sub.listener(undefined);
      }
      markReady();
      clean(previous?.userId ?? null);
      if (userId !== null) for (const key of SYNCED_KEYS) void pull(s, key);
      for (const sub of [...subscriptions]) {
        void read(sub.key)
          .then((r) => r.scope === s && s === scope && subscriptions.has(sub) && sub.listener(r.value))
          .catch(() => {});
      }
      updateSync();
    },

    async cleaned() {
      await cleaning;
    },

    async refresh() {
      const s = scope;
      if (s?.userId) await Promise.all(SYNCED_KEYS.map((key) => pull(s, key)));
    },

    getSync: () => sync,
    onSyncChange(listener) {
      syncListeners.add(listener);
      return () => syncListeners.delete(listener);
    },
  };
}
