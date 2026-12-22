import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  STORAGE_KEYS,
  addToWatchlist,
  normaliseComparisonHistory,
  normaliseWatchlist,
  recordComparison,
  refreshDetected,
  removeFromWatchlist,
  setAlertActive,
  setTargetPrice,
  type ComparisonRecord,
  type DetectedProduct,
  type KeyValueStore,
  type MinorUnits,
  type WatchlistItem,
} from '@pricepilot/shared';

/**
 * React access to persisted user data. Each app supplies its own storage
 * (chrome.storage in the extension, localStorage in the dashboard; Supabase
 * from Milestone 4) via <StoreProvider>.
 */
const StoreContext = createContext<KeyValueStore | null>(null);

export function StoreProvider({ store, children }: { store: KeyValueStore; children: ReactNode }) {
  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>;
}

export function useStore(): KeyValueStore {
  const store = useContext(StoreContext);
  if (!store) throw new Error('useStore must be used inside <StoreProvider>');
  return store;
}

/** Read a stored value (validated by `normalise`) and stay in sync with changes. */
export function useStoredValue<T>(key: string, normalise: (raw: unknown) => T): { value: T; loading: boolean } {
  const store = useStore();
  const [state, setState] = useState<{ value: T; loading: boolean }>(() => ({ value: normalise(undefined), loading: true }));

  useEffect(() => {
    let cancelled = false;
    store
      .get(key)
      .then((raw) => !cancelled && setState({ value: normalise(raw), loading: false }))
      .catch(() => !cancelled && setState((s) => ({ ...s, loading: false })));
    const unsubscribe = store.subscribe(key, (raw) => setState({ value: normalise(raw), loading: false }));
    return () => {
      cancelled = true;
      unsubscribe();
    };
    // `normalise` is expected to be a stable module-level function.
  }, [store, key]);

  return state;
}

/**
 * Read-modify-write against the *stored* value (not React state), so two
 * views open at once (popup + side panel) don't overwrite each other.
 */
function useUpdater<T>(key: string, normalise: (raw: unknown) => T) {
  const store = useStore();
  return useCallback(
    async (fn: (current: T) => T) => {
      const current = normalise(await store.get(key));
      await store.set(key, fn(current));
    },
    [store, key],
  );
}

export interface WatchlistApi {
  items: WatchlistItem[];
  loading: boolean;
  get: (productId: string) => WatchlistItem | undefined;
  /** Pass `detected` when saving a real product read from a page. */
  add: (productId: string, detected?: DetectedProduct) => Promise<void>;
  /** Update a saved real product with a newer sighting. */
  refresh: (detected: DetectedProduct) => Promise<void>;
  remove: (productId: string) => Promise<void>;
  setTarget: (productId: string, target: MinorUnits | null) => Promise<void>;
  setActive: (productId: string, active: boolean) => Promise<void>;
}

export function useWatchlist(): WatchlistApi {
  const { value: items, loading } = useStoredValue(STORAGE_KEYS.watchlist, normaliseWatchlist);
  const update = useUpdater(STORAGE_KEYS.watchlist, normaliseWatchlist);
  return {
    items,
    loading,
    get: (id) => items.find((i) => i.productId === id),
    add: (id, detected) => update((l) => addToWatchlist(l, id, new Date(), detected)),
    refresh: (detected) => update((l) => refreshDetected(l, detected)),
    remove: (id) => update((l) => removeFromWatchlist(l, id)),
    setTarget: (id, t) => update((l) => setTargetPrice(l, id, t, new Date())),
    setActive: (id, a) => update((l) => setAlertActive(l, id, a)),
  };
}

export function useComparisonHistory(): {
  records: ComparisonRecord[];
  loading: boolean;
  record: (productId: string) => Promise<void>;
  clear: () => Promise<void>;
} {
  const { value: records, loading } = useStoredValue(STORAGE_KEYS.comparisonHistory, normaliseComparisonHistory);
  const update = useUpdater(STORAGE_KEYS.comparisonHistory, normaliseComparisonHistory);
  return {
    records,
    loading,
    record: (id) => update((h) => recordComparison(h, id, new Date())),
    clear: () => update(() => []),
  };
}
