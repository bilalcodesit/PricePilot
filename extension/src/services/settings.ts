import { resolveDataMode, type DataMode } from '@pricepilot/shared';

/**
 * Extension settings persisted in chrome.storage.local.
 *
 * Why chrome.storage and not in-memory variables? Chrome suspends the
 * background service worker after ~30s idle, wiping its memory. Anything
 * that must survive that lives in storage and is re-read on wake-up.
 */
export interface ExtensionSettings {
  dataMode: DataMode;
}

const KEY = 'settings';

export const DEFAULT_SETTINGS: ExtensionSettings = {
  dataMode: resolveDataMode(import.meta.env.VITE_PRICEPILOT_MODE),
};

/** Validate whatever is in storage — never trust its shape blindly. */
export function normaliseSettings(raw: unknown): ExtensionSettings {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    dataMode: obj.dataMode === undefined ? DEFAULT_SETTINGS.dataMode : resolveDataMode(obj.dataMode),
  };
}

export async function getSettings(): Promise<ExtensionSettings> {
  const stored = await chrome.storage.local.get(KEY);
  return normaliseSettings(stored[KEY]);
}

export async function updateSettings(patch: Partial<ExtensionSettings>): Promise<ExtensionSettings> {
  const next = normaliseSettings({ ...(await getSettings()), ...patch });
  await chrome.storage.local.set({ [KEY]: next });
  return next;
}

/** Write defaults for any missing keys (called on install/update). */
export async function ensureSettings(): Promise<ExtensionSettings> {
  const settings = await getSettings();
  await chrome.storage.local.set({ [KEY]: settings });
  return settings;
}
