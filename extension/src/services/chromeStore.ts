import type { KeyValueStore } from '@pricepilot/shared';

/**
 * KeyValueStore backed by chrome.storage.local. Shared by the popup, side
 * panel and background worker, and survives service-worker suspension.
 * Change events fire in every open extension view, keeping them in sync.
 */
export const chromeStore: KeyValueStore = {
  async get(key) {
    const result = await chrome.storage.local.get(key);
    return result[key];
  },
  async set(key, value) {
    await chrome.storage.local.set({ [key]: value });
  },
  subscribe(key, listener) {
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && key in changes) listener(changes[key]!.newValue);
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => chrome.storage.onChanged.removeListener(onChanged);
  },
};
