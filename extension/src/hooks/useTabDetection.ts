import { useEffect, useState } from 'react';
import type { PageDetection } from '@pricepilot/shared';
import { detectionKey, getTabDetection } from '../services/tabDetections';

/** What PricePilot found on the tab in front of the shopper; follows tab switches. */
export function useTabDetection(): { detection: PageDetection | null; loading: boolean } {
  const [state, setState] = useState<{ detection: PageDetection | null; loading: boolean }>({ detection: null, loading: true });

  useEffect(() => {
    let cancelled = false;
    let tabId: number | undefined;
    let latest = 0;

    const refresh = async () => {
      const request = ++latest;
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const detection = tab?.id === undefined ? null : await getTabDetection(tab.id);
      // Ignore answers overtaken by a newer tab switch.
      if (cancelled || request !== latest) return;
      tabId = tab?.id;
      setState({ detection, loading: false });
    };
    const load = () => void refresh().catch(() => !cancelled && setState({ detection: null, loading: false }));

    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session' && (tabId === undefined || detectionKey(tabId) in changes)) load();
    };
    chrome.storage.onChanged.addListener(onChanged);
    chrome.tabs.onActivated.addListener(load);
    load();
    return () => {
      cancelled = true;
      chrome.storage.onChanged.removeListener(onChanged);
      chrome.tabs.onActivated.removeListener(load);
    };
  }, []);

  return state;
}
