import { resolveDataMode, type DataMode } from '@pricepilot/shared';

export interface ExtensionSettings {
  dataMode: DataMode;
}

/**
 * The mode this copy of the extension was built with (default: demo).
 *
 * Never kept in chrome.storage: a stored copy would outlive a rebuild and
 * silently override VITE_PRICEPILOT_MODE.
 */
export const builtInDataMode = (): DataMode => resolveDataMode(import.meta.env.VITE_PRICEPILOT_MODE);

/** Earlier versions stored the mode here. Nothing reads it now, so tidy it away. */
export const removeStoredSettings = (): Promise<void> => chrome.storage.local.remove('settings');
