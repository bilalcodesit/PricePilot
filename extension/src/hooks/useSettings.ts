import { useEffect, useState } from 'react';
import { DEFAULT_SETTINGS, getSettings, normaliseSettings, type ExtensionSettings } from '../services/settings';

/** Reads extension settings and stays in sync when they change elsewhere. */
export function useSettings(): ExtensionSettings {
  const [settings, setSettings] = useState<ExtensionSettings>(DEFAULT_SETTINGS);

  useEffect(() => {
    let cancelled = false;
    getSettings()
      .then((s) => !cancelled && setSettings(s))
      .catch(() => {
        /* fall back to defaults */
      });

    const onChange = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && changes.settings) setSettings(normaliseSettings(changes.settings.newValue));
    };
    chrome.storage.onChanged.addListener(onChange);
    return () => {
      cancelled = true;
      chrome.storage.onChanged.removeListener(onChange);
    };
  }, []);

  return settings;
}
