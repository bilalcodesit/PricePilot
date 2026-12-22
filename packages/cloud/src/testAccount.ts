import { DEFAULT_NOTIFICATION_PREFS, type ComparisonRecord, type NotificationPrefs, type WatchlistItem } from '@pricepilot/shared';
import { MESSAGES, RemoteError, type Remote } from './remote';

interface Person {
  watchlist: Map<string, WatchlistItem>;
  history: Map<string, ComparisonRecord>;
  prefs: NotificationPrefs | null;
}

export const unreachable = () => new RemoteError('unreachable', MESSAGES.unreachable);

/**
 * Test stand-in for the account database: follows the same rules, and every
 * request can be delayed or made to fail. Several stores can share one, as
 * several devices do.
 */
export function createTestAccount() {
  const people = new Map<string, Person>();
  const person = (id: string) => {
    let p = people.get(id);
    if (!p) people.set(id, (p = { watchlist: new Map(), history: new Map(), prefs: null }));
    return p;
  };
  const calls: { user: string; method: keyof Remote; args: unknown[] }[] = [];
  const copy = <T>(v: T): T => structuredClone(v);
  const hooks: {
    /** Runs before the request takes effect. Throw to refuse it, await to delay it. */
    before?: (method: keyof Remote, user: string, args: unknown[]) => void | Promise<void>;
    /** Runs after it took effect but before the answer arrives. */
    after?: (method: keyof Remote, user: string, args: unknown[]) => void | Promise<void>;
  } = {};

  function insert(p: Person, items: WatchlistItem[], keepExisting: boolean) {
    const next = new Map(p.watchlist);
    for (const i of items) {
      const old = next.get(i.productId);
      if (old && keepExisting) continue;
      const alert = old && i.targetPrice === null ? { targetPrice: old.targetPrice, alertActive: old.alertActive } : {};
      next.set(i.productId, { ...copy(i), ...alert });
    }
    if (next.size > 100) throw new RemoteError('limit', MESSAGES.limit);
    p.watchlist = next;
  }

  function remoteFor(user: string): Remote {
    const p = () => person(user);
    const real: Remote = {
      loadWatchlist: async () =>
        copy([...p().watchlist.values()].sort((a, b) => Date.parse(b.addedAt) - Date.parse(a.addedAt))),
      addItems: async (items) => insert(p(), items, false),
      addMissingItems: async (items) => insert(p(), items, true),
      patchItem: async (id, fields) => {
        const old = p().watchlist.get(id);
        if (!old) return false;
        p().watchlist.set(id, { ...old, ...copy(fields) });
        return true;
      },
      removeItems: async (ids) => ids.forEach((id) => p().watchlist.delete(id)),
      loadHistory: async () =>
        copy([...p().history.values()].sort((a, b) => Date.parse(b.viewedAt) - Date.parse(a.viewedAt)).slice(0, 50)),
      recordViews: async (records) => records.forEach((r) => p().history.set(r.productId, copy(r))),
      addMissingViews: async (records) =>
        records.forEach((r) => p().history.has(r.productId) || p().history.set(r.productId, copy(r))),
      removeViews: async (ids) => ids.forEach((id) => p().history.delete(id)),
      clearHistory: async () => p().history.clear(),
      loadPrefs: async () => copy(p().prefs),
      savePrefs: async (prefs) => void (p().prefs = { ...DEFAULT_NOTIFICATION_PREFS, ...p().prefs, ...prefs }),
      addMissingPrefs: async (prefs) => void (p().prefs ??= copy(prefs)),
    };
    return Object.fromEntries(
      Object.entries(real).map(([method, fn]) => [
        method,
        async (...args: unknown[]) => {
          const m = method as keyof Remote;
          calls.push({ user, method: m, args });
          await hooks.before?.(m, user, args);
          const result = await (fn as (...a: unknown[]) => Promise<unknown>)(...args);
          await hooks.after?.(m, user, args);
          return result;
        },
      ]),
    ) as unknown as Remote;
  }

  return { person, calls, hooks, remoteFor };
}

/** A promise to be settled by hand. */
export function gate() {
  let open = () => {};
  const passed = new Promise<void>((resolve) => (open = resolve));
  return { passed, open };
}
