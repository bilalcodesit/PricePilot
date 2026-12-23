import { useEffect, useState } from 'react';

/** 'account' and 'settings' have no tabs of their own: they open from the header. */
export type PanelTab = 'page' | 'samples' | 'compare' | 'watchlist' | 'account' | 'settings';
const TABS: readonly unknown[] = ['page', 'samples', 'compare', 'watchlist', 'account', 'settings'];
const KEY = 'panelTab';
const isTab = (v: unknown): v is PanelTab => TABS.includes(v);

/** Lets the popup choose which section the side panel opens on. */
export const requestPanelTab = (tab: PanelTab) => chrome.storage.session.set({ [KEY]: tab });

export function usePanelTab(): [PanelTab, (tab: PanelTab) => void] {
  const [tab, setTab] = useState<PanelTab>('page');
  useEffect(() => {
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      const next = area === 'session' ? changes[KEY]?.newValue : undefined;
      if (isTab(next)) setTab(next);
    };
    chrome.storage.onChanged.addListener(onChanged);
    chrome.storage.session
      .get(KEY)
      .then((r) => isTab(r[KEY]) && setTab(r[KEY]))
      .catch(() => {});
    return () => chrome.storage.onChanged.removeListener(onChanged);
  }, []);
  // Stored too, so asking for the same tab again later still counts as a change.
  return [tab, (t) => { setTab(t); void requestPanelTab(t); }];
}
