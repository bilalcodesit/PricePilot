import type { DataMode, LiveClient, LiveProductView } from '@pricepilot/shared';
import { messagesFor, reachedTarget, type AlertMessage } from './notifications';
import { oneAtATime, readAlertState, writeAlertState } from './state';

export const ALARM_NAME = 'check-targets';
/** How often our own server is asked for news. Shops are never contacted because of this. */
export const ALARM_MINUTES = 5;

/** Keep the alarm going in live mode, without restarting its wait. Demo mode has none, even if a live build left one. */
export async function keepAlarm(mode: DataMode): Promise<void> {
  if (mode !== 'live') {
    await chrome.alarms.clear(ALARM_NAME);
    return;
  }
  const alarm = await chrome.alarms.get(ALARM_NAME);
  if (alarm?.periodInMinutes === ALARM_MINUTES) return;
  await chrome.alarms.create(ALARM_NAME, { delayInMinutes: 1, periodInMinutes: ALARM_MINUTES });
}

export interface CheckOptions {
  mode: DataMode;
  client: Pick<LiveClient, 'listProducts'>;
  isOn: () => Promise<boolean>;
  show: (message: AlertMessage) => Promise<boolean>;
}

/** Ask the local server which targets have been reached, and mention each once. */
export function checkTargets({ mode, client, isOn, show }: CheckOptions): Promise<void> {
  if (mode !== 'live') return Promise.resolve();
  return oneAtATime(async () => {
    if (!(await isOn())) return;
    let products: LiveProductView[];
    try {
      products = await client.listProducts();
    } catch {
      // Usually the server just isn't running, which is normal. The side panel explains any real problem.
      return;
    }

    const before = await readAlertState();
    // Forget products that have gone, and those back above their target.
    const current = new Map(products.flatMap((p) => (p.target?.reachedAt ? [[p.id, p.target.reachedAt] as const] : [])));
    const told = Object.fromEntries(Object.entries(before.told).filter(([id]) => current.has(id)));
    const save = () => writeAlertState({ since: before.since, told });
    let saved = Object.keys(told).length === Object.keys(before.told).length;

    const news = products
      .map(reachedTarget)
      .filter((r) => r !== null)
      .filter((r) => told[r.productId] !== r.reachedAt && !(before.since && r.reachedAt < before.since));
    // It may have been switched off while the server was answering.
    if (news.length > 0 && (await isOn())) {
      for (const { about, message } of messagesFor(news)) {
        const previous = about.map((r) => [r.productId, told[r.productId]] as const);
        // Written down before it's shown: if Chrome stops us in between, silence is better than a repeat.
        for (const r of about) told[r.productId] = r.reachedAt;
        await save();
        saved = true;
        if (await show(message)) continue;
        for (const [id, at] of previous) {
          if (at === undefined) delete told[id];
          else told[id] = at;
        }
        await save();
      }
    }
    if (!saved) await save();
  });
}
