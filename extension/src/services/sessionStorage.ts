import type { SessionStorage } from '@pricepilot/cloud';
import { restrictStorageAccess } from './storageAccess';

/** Where the sign-in session is kept, so it survives closing the side panel and Chrome. */
export const chromeSessionStorage: SessionStorage = {
  async getItem(key) {
    const value: unknown = (await chrome.storage.local.get(key))[key];
    return typeof value === 'string' ? value : null;
  },
  async setItem(key, value) {
    await restrictStorageAccess(); // before the first token is ever written
    await chrome.storage.local.set({ [key]: value });
  },
  async removeItem(key) {
    await chrome.storage.local.remove(key);
  },
};
