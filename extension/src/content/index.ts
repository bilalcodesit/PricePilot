/**
 * Content script: runs on supported retailer pages, reads the product being
 * viewed and tells the background worker. Read-only: it never changes the page.
 */
import type { PageDetection } from '@pricepilot/shared';
import { isReportMessage, type DetectionMessage } from '../services/messages';
import { adapterFor } from './adapters';

const RECHECK_MS = 800;

let lastSent: string | undefined;
let timer: number | undefined;

function detect(): PageDetection | null {
  const adapter = adapterFor(location.href);
  const url = new URL(location.href);
  return adapter?.isProductPage(url) ? adapter.extract(document, url, new Date()) : null;
}

/** Everything except the timestamp, so an unchanged page isn't re-sent. */
const fingerprint = (d: PageDetection | null) => JSON.stringify(d, (k, v: unknown) => (k === 'observedAt' ? undefined : v));

function report(force = false) {
  const detection = detect();
  const print = fingerprint(detection);
  if (!force && print === lastSent) return;
  lastSent = print;
  const message: DetectionMessage = { type: 'pricepilot/detection', detection };
  // Rejects if the extension was updated while this page was open.
  chrome.runtime.sendMessage(message).catch(stop);
}

// Retailer pages keep changing after they load (stock, prices, variant
// switches), so re-check after changes, at most once per interval.
const observer = new MutationObserver(() => {
  timer ??= window.setTimeout(() => {
    timer = undefined;
    if (!chrome.runtime?.id) return stop();
    report();
  }, RECHECK_MS);
});

function stop() {
  observer.disconnect();
  window.clearTimeout(timer);
}

chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.id === chrome.runtime.id && isReportMessage(message)) report(true);
});

report();
observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
