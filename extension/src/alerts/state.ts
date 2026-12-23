import { STORAGE_KEYS, normaliseNotificationPrefs } from '@pricepilot/shared';

/** What has been said about target prices, kept in chrome.storage.local. */
export const ALERTS_KEY = 'targetAlerts';

export interface AlertState {
  /** Targets reached before this are never mentioned. Null until notifications have been switched back on. */
  since: string | null;
  /** For each product, the `reachedAt` a notification has been shown for. */
  told: Record<string, string>;
}

const isTime = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v));

/** Anything of the wrong shape is dropped, at worst repeating a notification. */
export function normaliseAlertState(raw: unknown): AlertState {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const told = o.told && typeof o.told === 'object' && !Array.isArray(o.told) ? o.told : {};
  return {
    since: isTime(o.since) ? o.since : null,
    told: Object.fromEntries(Object.entries(told).filter((e): e is [string, string] => isTime(e[1]))),
  };
}

export const readAlertState = async (): Promise<AlertState> =>
  normaliseAlertState((await chrome.storage.local.get(ALERTS_KEY))[ALERTS_KEY]);
export const writeAlertState = (state: AlertState): Promise<void> => chrome.storage.local.set({ [ALERTS_KEY]: state });

/** Everything that reads and then writes the record goes one at a time, so two can't both think a target is new. */
let queue: Promise<unknown> = Promise.resolve();
export function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
  const result = queue.then(work);
  queue = result.catch(() => {});
  return result;
}

/**
 * Did this change to chrome.storage.local switch notifications back on, or clear
 * the record? Either way, only targets reached from now on are news.
 */
export function startsAfresh(changes: Record<string, { oldValue?: unknown; newValue?: unknown }>): boolean {
  const prefs = changes[STORAGE_KEYS.notificationPrefs];
  const switchedOn =
    !!prefs && !normaliseNotificationPrefs(prefs.oldValue).browser && normaliseNotificationPrefs(prefs.newValue).browser;
  const record = changes[ALERTS_KEY];
  return switchedOn || (!!record && record.newValue === undefined);
}

export const startFrom = (now: Date): Promise<void> =>
  oneAtATime(async () => writeAlertState({ ...(await readAlertState()), since: now.toISOString() }));
