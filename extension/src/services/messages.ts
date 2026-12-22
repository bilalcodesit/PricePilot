import { normaliseDetection, retailerFromUrl, type PageDetection } from '@pricepilot/shared';

/** Content script → background: what this page shows (null = not a product page). */
export interface DetectionMessage {
  type: 'pricepilot/detection';
  detection: PageDetection | null;
}
/** Background → content script: send your current state again. */
export interface ReportMessage {
  type: 'pricepilot/report';
}

export const isReportMessage = (m: unknown): m is ReportMessage =>
  !!m && typeof m === 'object' && (m as { type?: unknown }).type === 'pricepilot/report';

/**
 * Check a message really came from our own content script, in the main frame of
 * a supported retailer's tab, and describes that same retailer.
 */
export function readDetectionMessage(
  message: unknown,
  sender: Pick<chrome.runtime.MessageSender, 'id' | 'tab' | 'frameId' | 'url'>,
  extensionId: string,
): { tabId: number; detection: PageDetection | null } | null {
  if (!message || typeof message !== 'object') return null;
  const m = message as Record<string, unknown>;
  if (m.type !== 'pricepilot/detection' || sender.id !== extensionId) return null;
  const tabId = sender.tab?.id;
  if (tabId === undefined || sender.frameId !== 0) return null;
  const retailer = retailerFromUrl(sender.url ?? '')?.id;
  if (!retailer) return null;

  if (m.detection === null) return { tabId, detection: null };
  const detection = normaliseDetection(m.detection);
  if (!detection) return null;
  const claimed = detection.status === 'product' ? detection.product.retailer : detection.retailer;
  return claimed === retailer ? { tabId, detection } : null;
}
