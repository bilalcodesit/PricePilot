/**
 * Background service worker (Manifest V3).
 *
 * Rules for MV3 service workers:
 *  - Chrome may stop this worker at any time when idle. Keep NO important
 *    state in global variables; persist it in chrome.storage.
 *  - Register all event listeners synchronously at the top level, so Chrome
 *    can wake the worker and deliver the event after a suspension.
 *
 * Keeps track of which product each tab is showing. In live mode it also asks
 * the local price server every few minutes whether a target price has been
 * reached, and shows a notification if so. The rules are in ../alerts.
 */
import { createLiveClient } from '@pricepilot/shared';
import { ALARM_NAME, checkTargets, keepAlarm } from '../alerts/check';
import { forgetNotification, openNotification, showNotification } from '../alerts/notifications';
import { startFrom, startsAfresh } from '../alerts/state';
import { notificationsOn } from '../services/notificationSetting';
import { builtInDataMode, removeStoredSettings } from '../services/settings';
import { createLogger } from '../services/logger';
import { readDetectionMessage, type ReportMessage } from '../services/messages';
import { restrictStorageAccess } from '../services/storageAccess';
import { setTabDetection } from '../services/tabDetections';
import type { PageDetection } from '@pricepilot/shared';

const log = createLogger('background');

// Every time the worker starts, before any page can matter.
void restrictStorageAccess();
keepAlarm(builtInDataMode()).catch((err: unknown) => log.error('Could not set the alarm', err));

chrome.runtime.onInstalled.addListener((details) => {
  log.info(`Installed (${details.reason}); data mode = ${builtInDataMode()}`);
  removeStoredSettings().catch((err: unknown) => log.error('Could not remove old settings', err));
});

// Having this listener is what starts the worker, and so does both of the above, as soon as Chrome opens.
chrome.runtime.onStartup.addListener(() => void restrictStorageAccess());

/** A £ on the toolbar icon means a price was found on this page. */
async function showBadge(tabId: number, detection: PageDetection | null) {
  const found = detection?.status === 'product';
  await chrome.action.setBadgeBackgroundColor({ tabId, color: '#FFD92E' });
  await chrome.action.setBadgeText({ tabId, text: found ? '£' : '' });
  await chrome.action.setTitle({ tabId, title: found ? 'PricePilot: price found on this page' : 'PricePilot' });
}

async function update(tabId: number, detection: PageDetection | null) {
  await setTabDetection(tabId, detection);
  // The tab can close at any moment; a missing badge then doesn't matter.
  await showBadge(tabId, detection).catch(() => {});
}

const onError = (err: unknown) => log.error('Could not update tab state', err);

chrome.runtime.onMessage.addListener((message, sender) => {
  const read = readDetectionMessage(message, sender, chrome.runtime.id);
  if (read) update(read.tabId, read.detection).catch(onError);
});

chrome.tabs.onUpdated.addListener((tabId, change) => {
  // Moving to a new page: forget the old product straight away...
  if (change.status === 'loading') update(tabId, null).catch(onError);
  // ...then ask the page for its state, in case it reported before the reset.
  // Pages without our content script don't answer, which is expected.
  if (change.status === 'complete') {
    const ask: ReportMessage = { type: 'pricepilot/report' };
    chrome.tabs.sendMessage(tabId, ask).catch(() => {});
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  setTabDetection(tabId, null).catch(onError);
});

const onAlertError = (err: unknown) => log.error('Could not deal with a target price', err);

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== ALARM_NAME) return;
  checkTargets({
    mode: builtInDataMode(),
    client: createLiveClient(),
    isOn: notificationsOn,
    show: showNotification,
  }).catch(onAlertError);
});

chrome.notifications.onClicked.addListener((id) => {
  openNotification(id).catch(onAlertError);
});
chrome.notifications.onClosed.addListener((id) => {
  forgetNotification(id).catch(onAlertError);
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && startsAfresh(changes)) startFrom(new Date()).catch(onAlertError);
});
