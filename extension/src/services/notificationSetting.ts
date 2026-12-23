import { STORAGE_KEYS, normaliseNotificationPrefs } from '@pricepilot/shared';
import { chromeStore } from './chromeStore';

/** Whether this browser shows a notification when a target price is reached. On unless switched off. */
export const notificationsOn = async (): Promise<boolean> =>
  normaliseNotificationPrefs(await chromeStore.get(STORAGE_KEYS.notificationPrefs)).browser;

export async function setNotificationsOn(on: boolean): Promise<void> {
  const prefs = normaliseNotificationPrefs(await chromeStore.get(STORAGE_KEYS.notificationPrefs));
  await chromeStore.set(STORAGE_KEYS.notificationPrefs, { ...prefs, browser: on });
}
