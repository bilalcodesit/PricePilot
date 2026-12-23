import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveError, STORAGE_KEYS, type LiveProductView } from '@pricepilot/shared';
import { notificationsOn, setNotificationsOn } from '../services/notificationSetting';
import { installFakeChrome } from '../testing/fakeChrome';
import { listing, product } from '../testing/fakeServer';
import { ALARM_MINUTES, ALARM_NAME, checkTargets, keepAlarm } from './check';
import { forgetNotification, openNotification, showNotification } from './notifications';
import { ALERTS_KEY, normaliseAlertState, startFrom, startsAfresh } from './state';

const DAY1 = '2026-12-21T09:00:00.000Z';
const DAY2 = '2026-12-22T09:00:00.000Z';

let fake: ReturnType<typeof installFakeChrome>;
let products: LiveProductView[];
const listProducts = vi.fn(async () => products);
const tick = (mode: 'live' | 'demo' = 'live') => checkTargets({ mode, client: { listProducts }, isOn: notificationsOn, show: showNotification });
const told = () => (fake.local.data[ALERTS_KEY] as { told: unknown } | undefined)?.told;

/** At Scan for this many pence, with a target of £380.00. */
const drive = (price: number, reachedAt: string | null = DAY1, id = 'p1', extra: Partial<LiveProductView> = {}) =>
  product(id, [listing('scan', { price })], { target: { amount: 38000, setAt: DAY1, reachedAt }, ...extra });

beforeEach(() => {
  fake = installFakeChrome();
  products = [drive(37999)];
  listProducts.mockReset().mockImplementation(async () => products);
});

describe('the alarm', () => {
  it('is made once in live mode, and not restarted', async () => {
    await keepAlarm('live');
    await keepAlarm('live');
    expect(fake.alarms.set[ALARM_NAME]).toMatchObject({ periodInMinutes: ALARM_MINUTES });
    expect(fake.alarms.created).toBe(1);
  });
  it('is removed in demo mode', async () => {
    await keepAlarm('live');
    await keepAlarm('demo');
    expect(fake.alarms.set).toEqual({});
  });
});

describe('when to notify', () => {
  it('says so once, with the price, shop, product and target', async () => {
    await tick();
    await tick();
    expect(fake.notifications.shown).toEqual([
      {
        id: `target:p1:${DAY1}`,
        title: 'Target reached: £379.99 at Scan',
        message: 'ACME Drive 2TB\nYour target was £380.00. Before delivery.',
        iconUrl: 'chrome-extension://fakeextensionid/icons/icon-128.png',
      },
    ]);
    expect(told()).toEqual({ p1: DAY1 });
  });

  it('counts delivery when every shop gives it, and says so', async () => {
    products = [product('p1', [listing('scan', { price: 37000, latest: { deliveryCost: { amount: 500, currency: 'GBP' } } })], { target: { amount: 38000, setAt: DAY1, reachedAt: DAY1 } })];
    await tick();
    expect(fake.notifications.shown[0]).toMatchObject({ title: 'Target reached: £375.00 at Scan', message: expect.stringContaining('Including delivery.') });
  });

  it.each<[string, () => LiveProductView]>([
    ['there is no target', () => ({ ...drive(37999), target: null })],
    ['it has not been reached', () => drive(38001, null)],
    ['the price is above it again', () => drive(38001)],
    ['the price is out of date', () => product('p1', [listing('scan', { price: 37999, read: 30 })], { target: drive(1).target })],
    ['it cannot be bought', () => product('p1', [listing('scan', { price: 37999, latest: { availability: 'out_of_stock' } })], { target: drive(1).target })],
  ])('says nothing when %s', async (_why, make) => {
    products = [make()];
    await tick();
    expect(fake.notifications.shown).toEqual([]);
    expect(told() ?? {}).toEqual({});
  });

  it('notifies again after going above the target and falling again', async () => {
    await tick();
    products = [drive(39000, null)];
    await tick();
    expect(told()).toEqual({});
    products = [drive(37500, DAY2)];
    await tick();
    expect(fake.notifications.shown.map((n) => n.id)).toEqual([`target:p1:${DAY1}`, `target:p1:${DAY2}`]);
  });

  it('forgets products that have gone', async () => {
    await tick();
    products = [];
    await tick();
    expect(told()).toEqual({});
  });

  it('does nothing in demo mode, or when the server is not running', async () => {
    const consoles = (['warn', 'error', 'info', 'log'] as const).map((m) => vi.spyOn(console, m));
    await tick('demo');
    expect(listProducts).not.toHaveBeenCalled();
    listProducts.mockRejectedValue(new LiveError('not_running', 'Not running'));
    await tick();
    expect(fake.notifications.shown).toEqual([]);
    consoles.forEach((c) => expect(c).not.toHaveBeenCalled());
    // The record isn't touched, so nothing is forgotten or repeated.
    expect(told()).toBeUndefined();
  });
});

describe('no repeats, and none lost', () => {
  it('shows one when two checks overlap', async () => {
    await Promise.all([tick(), tick()]);
    expect(fake.notifications.shown).toHaveLength(1);
  });

  it('writes it down before showing it', async () => {
    const show = vi.fn(async () => {
      expect(told()).toEqual({ p1: DAY1 });
      return true;
    });
    await checkTargets({ mode: 'live', client: { listProducts }, isOn: notificationsOn, show });
    expect(show).toHaveBeenCalledOnce();
  });

  it('shows nothing if it cannot be written down', async () => {
    vi.spyOn(chrome.storage.local, 'set').mockRejectedValue(new Error('full'));
    await expect(tick()).rejects.toThrow('full');
    expect(fake.notifications.shown).toEqual([]);
  });

  it.each(['refuse', 'permission'] as const)('tries again later if Chrome would not show it (%s)', async (how) => {
    if (how === 'refuse') fake.notifications.refuse = true;
    else fake.notifications.permission = 'denied';
    await tick();
    expect(told()).toEqual({});
    expect(fake.session.data).toEqual({});
    fake.notifications.refuse = false;
    fake.notifications.permission = 'granted';
    await tick();
    expect(fake.notifications.shown).toHaveLength(1);
  });

  it('drops anything damaged from the record', () => {
    const empty = { since: null, told: {} };
    for (const bad of [undefined, null, 'x', [], { told: [DAY1] }, { since: 5, told: 'x' }]) expect(normaliseAlertState(bad)).toEqual(empty);
    expect(normaliseAlertState({ since: DAY1, told: { a: DAY1, b: 'soon', c: 7 }, extra: 1 })).toEqual({ since: DAY1, told: { a: DAY1 } });
  });
});

describe('switched off', () => {
  /** What the background worker does with each change. */
  const listen = (now: string) =>
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && startsAfresh(changes)) void startFrom(new Date(now));
    });

  it('asks nothing and shows nothing', async () => {
    await setNotificationsOn(false);
    await tick();
    expect(listProducts).not.toHaveBeenCalled();
    expect(fake.notifications.shown).toEqual([]);
  });

  it('stays quiet if switched off while the server answers', async () => {
    listProducts.mockImplementation(async () => {
      await setNotificationsOn(false);
      return products;
    });
    await tick();
    expect(fake.notifications.shown).toEqual([]);
  });

  it('switching on starts from then', async () => {
    listen('2026-12-21T12:00:00.000Z');
    await setNotificationsOn(false);
    await setNotificationsOn(true);
    await tick();
    expect(fake.notifications.shown).toEqual([]);
    products = [drive(37500, DAY2)];
    await tick();
    expect(fake.notifications.shown).toHaveLength(1);
  });

  it('clearing saved data does not repeat old ones', async () => {
    listen('2026-12-21T12:00:00.000Z');
    await tick();
    await chrome.storage.local.clear();
    await tick();
    expect(fake.notifications.shown).toHaveLength(1);
  });

  it('starts afresh only when switched on or cleared', () => {
    const key = STORAGE_KEYS.notificationPrefs;
    expect(startsAfresh({ [key]: { oldValue: { browser: true }, newValue: { browser: false } } })).toBe(false);
    expect(startsAfresh({ [key]: { newValue: { browser: true } } })).toBe(false);
    expect(startsAfresh({ [ALERTS_KEY]: { newValue: { since: null, told: {} } } })).toBe(false);
    expect(startsAfresh({ watchlist: {} })).toBe(false);
    expect(startsAfresh({ [key]: { oldValue: { browser: false } } })).toBe(true);
  });
});

describe('the notification itself', () => {
  it('shows up to three separately, and one for more', async () => {
    products = ['a', 'b', 'c'].map((id) => drive(37999, DAY1, id));
    await tick();
    expect(fake.notifications.shown).toHaveLength(3);

    products = [...products, ...['d', 'e', 'f', 'g'].map((id) => drive(37999, DAY2, id, { name: `Drive ${id}` }))];
    await tick();
    expect(fake.notifications.shown).toHaveLength(4);
    expect(fake.notifications.shown[3]).toMatchObject({
      title: '4 products reached your target price',
      message: 'Drive d\nDrive e\nand 2 more. Open PricePilot to see them.',
    });
    await tick();
    expect(fake.notifications.shown).toHaveLength(4);
  });

  it('keeps the name to one plain, short line', async () => {
    products = [drive(37999, DAY1, 'p1', { name: `<b>Drive</b>\n\u202e ${'x'.repeat(200)}` })];
    await tick();
    const [name, ...rest] = fake.notifications.shown[0]!.message.split('\n');
    expect(name).toMatch(/^<b>Drive<\/b> x+…$/);
    expect(name!.length).toBeLessThanOrEqual(80);
    expect(rest).toHaveLength(1);
  });

  it('opens the shop once when clicked, and tidies up', async () => {
    await tick();
    const { id } = fake.notifications.shown[0]!;
    await openNotification(id);
    await openNotification(id);
    expect(fake.opened).toEqual(['https://www.scan.co.uk/products/acme-drive']);
    expect(fake.notifications.cleared).toContain(id);
    expect(fake.session.data).toEqual({});
  });

  it('opens nothing for one about several products, or that is not ours', async () => {
    products = ['a', 'b', 'c', 'd'].map((id) => drive(37999, DAY1, id));
    await tick();
    await openNotification(fake.notifications.shown[0]!.id);
    await openNotification('someone-else');
    expect(fake.opened).toEqual([]);
  });

  it('forgets the link when closed', async () => {
    await tick();
    await forgetNotification(fake.notifications.shown[0]!.id);
    expect(fake.session.data).toEqual({});
  });
});
