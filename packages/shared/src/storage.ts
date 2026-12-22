/**
 * Minimal async key-value storage contract. The extension implements it with
 * chrome.storage.local, the dashboard with localStorage, and later Supabase
 * can sit behind the same shape. Values must be JSON-serialisable.
 */
export interface KeyValueStore {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  /** Call `listener` with the new raw value whenever `key` changes. Returns an unsubscribe function. */
  subscribe(key: string, listener: (value: unknown) => void): () => void;
}

/** Storage keys shared by every app. */
export const STORAGE_KEYS = {
  settings: 'settings',
  watchlist: 'watchlist',
  comparisonHistory: 'comparisonHistory',
  activeProduct: 'activeProduct',
  notificationPrefs: 'notificationPrefs',
} as const;

/** In-memory store, used in tests. */
export function createMemoryStore(initial: Record<string, unknown> = {}): KeyValueStore {
  const data = new Map(Object.entries(initial));
  const listeners = new Map<string, Set<(v: unknown) => void>>();
  return {
    async get(key) {
      return data.get(key);
    },
    async set(key, value) {
      data.set(key, value);
      listeners.get(key)?.forEach((l) => l(value));
    },
    subscribe(key, listener) {
      const set = listeners.get(key) ?? new Set();
      set.add(listener);
      listeners.set(key, set);
      return () => set.delete(listener);
    },
  };
}
