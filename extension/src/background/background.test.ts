import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ALARM_NAME } from '../alerts/check';
import { setNotificationsOn } from '../services/notificationSetting';
import { ALERTS_KEY } from '../alerts/state';
import { installFakeChrome } from '../testing/fakeChrome';
import { listing, product } from '../testing/fakeServer';

let fake: ReturnType<typeof installFakeChrome>;
const server = vi.fn<typeof fetch>();

/** As Chrome does each time the worker wakes: everything runs again from the top. */
async function wake(mode: 'live' | 'demo') {
  fake.stopWorker();
  vi.resetModules();
  vi.stubEnv('VITE_PRICEPILOT_MODE', mode);
  await import('.');
}

beforeEach(() => {
  fake = installFakeChrome();
  vi.stubGlobal('fetch', server);
  vi.spyOn(console, 'info').mockImplementation(() => {});
  const products = [product('p1', [listing('scan', { price: 37999 })], { target: { amount: 38000, setAt: '2026-12-21T09:00:00.000Z', reachedAt: '2026-12-21T09:00:00.000Z' } })];
  server.mockReset().mockImplementation(async () => new Response(JSON.stringify({ products })));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('live: asks only the local server, notifies, and opens the shop after the worker has restarted', async () => {
  await wake('live');
  await vi.waitFor(() => expect(fake.alarms.set).toHaveProperty(ALARM_NAME));
  fake.alarms.onAlarm.fire({ name: 'something-else' });
  expect(server).not.toHaveBeenCalled();
  fake.alarms.onAlarm.fire({ name: ALARM_NAME });
  await vi.waitFor(() => expect(fake.notifications.shown).toHaveLength(1));
  expect(server.mock.calls.map(([url]) => url)).toEqual(['http://127.0.0.1:4317/api/products']);

  await wake('live');
  expect(fake.alarms.created).toBe(1);
  fake.notifications.onClicked.fire(fake.notifications.shown[0]!.id);
  await vi.waitFor(() => expect(fake.opened).toEqual(['https://www.scan.co.uk/products/acme-drive']));
});

it('live: switching notifications on starts from then', async () => {
  await wake('live');
  await setNotificationsOn(false);
  await setNotificationsOn(true);
  await vi.waitFor(() => expect(fake.local.data[ALERTS_KEY]).toMatchObject({ since: expect.any(String) }));
  fake.alarms.onAlarm.fire({ name: ALARM_NAME });
  await vi.waitFor(() => expect(server).toHaveBeenCalled());
  await new Promise((r) => setTimeout(r, 20));
  expect(fake.notifications.shown).toEqual([]);
});

it('demo: clears an old alarm, and never asks the server', async () => {
  await chrome.alarms.create(ALARM_NAME, { periodInMinutes: 5 });
  await wake('demo');
  await vi.waitFor(() => expect(fake.alarms.set).toEqual({}));
  fake.alarms.onAlarm.fire({ name: ALARM_NAME });
  await new Promise((r) => setTimeout(r, 20));
  expect(server).not.toHaveBeenCalled();
  expect(fake.notifications.shown).toEqual([]);
});
