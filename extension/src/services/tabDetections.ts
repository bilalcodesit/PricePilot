import { normaliseDetection, type PageDetection } from '@pricepilot/shared';

/**
 * Per-tab detections, kept in chrome.storage.session: it survives the service
 * worker being suspended but is wiped when Chrome closes, so pages the shopper
 * looked at are never written to disk.
 */
export const detectionKey = (tabId: number) => `detection:${tabId}`;

export async function getTabDetection(tabId: number): Promise<PageDetection | null> {
  const key = detectionKey(tabId);
  return normaliseDetection((await chrome.storage.session.get(key))[key]);
}

export async function setTabDetection(tabId: number, detection: PageDetection | null): Promise<void> {
  if (detection) await chrome.storage.session.set({ [detectionKey(tabId)]: detection });
  else await chrome.storage.session.remove(detectionKey(tabId));
}
