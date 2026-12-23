import { builtInDataMode, type ExtensionSettings } from '../services/settings';

/** Settings for the popup and side panel. The mode is fixed when the extension is built. */
export function useSettings(): ExtensionSettings {
  return { dataMode: builtInDataMode() };
}
