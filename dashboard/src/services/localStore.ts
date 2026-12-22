import type { KeyValueStore } from '@pricepilot/shared';

/**
 * KeyValueStore backed by the browser's localStorage. Holds everything when
 * nobody is signed in; `cloud.ts` puts the account on top of it.
 */
const PREFIX = 'pricepilot:';
const listeners = new Map<string, Set<(v: unknown) => void>>();

function read(key: string): unknown {
  try {
    const raw = window.localStorage.getItem(PREFIX + key);
    return raw === null ? undefined : JSON.parse(raw);
  } catch {
    return undefined; // corrupted or blocked storage → treat as empty
  }
}

function notify(key: string, value: unknown) {
  listeners.get(key)?.forEach((l) => l(value));
}

// Keep multiple open dashboard tabs in sync.
window.addEventListener('storage', (e) => {
  if (e.key?.startsWith(PREFIX)) {
    const key = e.key.slice(PREFIX.length);
    notify(key, read(key));
  }
});

export const localStore: KeyValueStore = {
  async get(key) {
    return read(key);
  },
  async set(key, value) {
    try {
      window.localStorage.setItem(PREFIX + key, JSON.stringify(value));
    } catch {
      throw new Error('Could not save — your browser storage may be full or disabled.');
    }
    notify(key, value);
  },
  subscribe(key, listener) {
    const set = listeners.get(key) ?? new Set();
    set.add(listener);
    listeners.set(key, set);
    return () => set.delete(listener);
  },
};

/**
 * Remove all PricePilot data from this browser. Only for when nobody is signed
 * in: it would also take the account's cached data without signing out.
 */
export function clearLocalData() {
  const keys: string[] = [];
  for (let i = 0; i < window.localStorage.length; i++) {
    const k = window.localStorage.key(i);
    if (k?.startsWith(PREFIX)) keys.push(k);
  }
  keys.forEach((k) => {
    window.localStorage.removeItem(k);
    notify(k.slice(PREFIX.length), undefined);
  });
}
