import type { DetectedProduct, PageDetection } from '@pricepilot/shared';

/** An event that tests can set off. */
function fakeEvent<A extends unknown[]>() {
  const listeners = new Set<(...args: A) => void>();
  return {
    addListener: (l: (...args: A) => void) => void listeners.add(l),
    removeListener: (l: (...args: A) => void) => void listeners.delete(l),
    fire: (...args: A) => [...listeners].forEach((l) => l(...args)),
    removeAll: () => listeners.clear(),
  };
}

/** Just enough of `chrome` for tests: storage, one active tab, windows, alarms and notifications. */
export function installFakeChrome() {
  type Changes = Record<string, { oldValue?: unknown; newValue?: unknown }>;
  type Listener = (changes: Changes, area: string) => void;
  const listeners = new Set<Listener>();
  const area = (name: string) => {
    const data: Record<string, unknown> = {};
    const emit = (changes: Changes) => [...listeners].forEach((l) => l(changes, name));
    return {
      data,
      get: async (key: string) => (key in data ? { [key]: data[key] } : {}),
      set: async (values: Record<string, unknown>) => {
        const changes = Object.fromEntries(Object.entries(values).map(([k, newValue]) => [k, { oldValue: data[k], newValue }]));
        Object.assign(data, values);
        emit(changes);
      },
      remove: async (key: string) => {
        const oldValue = data[key];
        delete data[key];
        emit({ [key]: { oldValue } });
      },
      clear: async () => {
        const old = Object.entries(data);
        old.forEach(([key]) => delete data[key]);
        emit(Object.fromEntries(old.map(([key, oldValue]) => [key, { oldValue }])));
      },
      setAccessLevel: async (_: { accessLevel: string }) => {},
    };
  };
  const local = area('local');
  const session = area('session');
  const event = { addListener() {}, removeListener() {} };
  const alarms = {
    /** Every alarm there is, by name. */
    set: {} as Record<string, chrome.alarms.AlarmCreateInfo>,
    created: 0,
    onAlarm: fakeEvent<[{ name: string }]>(),
  };
  const notifications = {
    /** Everything shown, in order. */
    shown: [] as { id: string; title: string; message: string; iconUrl: string }[],
    cleared: [] as string[],
    /** When true, Chrome refuses to show anything. */
    refuse: false,
    permission: 'granted' as 'granted' | 'denied',
    onClicked: fakeEvent<[string]>(),
    onClosed: fakeEvent<[string, boolean]>(),
  };
  const opened: string[] = [];
  (globalThis as { chrome?: unknown }).chrome = {
    storage: {
      local,
      session,
      onChanged: { addListener: (l: Listener) => listeners.add(l), removeListener: (l: Listener) => listeners.delete(l) },
    },
    runtime: {
      id: 'fakeextensionid',
      getURL: (path: string) => `chrome-extension://fakeextensionid/${path}`,
      onInstalled: fakeEvent(),
      onStartup: fakeEvent(),
      onMessage: fakeEvent(),
    },
    tabs: {
      query: async () => [{ id: 1 }],
      create: async ({ url }: { url: string }) => void opened.push(url),
      onActivated: event,
      onUpdated: fakeEvent(),
      onRemoved: fakeEvent(),
    },
    alarms: {
      get: async (name: string) => alarms.set[name],
      create: async (name: string, info: chrome.alarms.AlarmCreateInfo) => {
        alarms.set[name] = info;
        alarms.created++;
      },
      clear: async (name: string) => delete alarms.set[name],
      onAlarm: alarms.onAlarm,
    },
    notifications: {
      getPermissionLevel: async () => notifications.permission,
      create: async (id: string, options: { title: string; message: string; iconUrl: string }) => {
        if (notifications.refuse) throw new Error('Unable to show the notification.');
        const { title, message, iconUrl } = options;
        notifications.shown.push({ id, title, message, iconUrl });
        return id;
      },
      clear: async (id: string) => {
        notifications.cleared.push(id);
        return true;
      },
      onClicked: notifications.onClicked,
      onClosed: notifications.onClosed,
    },
    windows: { getCurrent: async () => ({ id: 1 }) },
    sidePanel: { open: async () => {} },
  };
  return {
    local,
    session,
    alarms,
    notifications,
    /** Addresses opened in a new tab. */
    opened,
    /** As when Chrome stops the background worker: what it was listening for goes with it. */
    stopWorker() {
      listeners.clear();
      for (const e of [alarms.onAlarm, notifications.onClicked, notifications.onClosed]) e.removeAll();
    },
    showPage: (detection: PageDetection | null) => session.set({ 'detection:1': detection }),
  };
}

export const kettle = (over: Partial<DetectedProduct> = {}): DetectedProduct => ({
  retailer: 'currys',
  url: 'https://www.currys.co.uk/products/bosch-kettle-10111111.html',
  title: 'BOSCH Styline Jug Kettle',
  brand: 'BOSCH',
  identifiers: { retailerSku: '10111111' },
  price: { amount: 6499, currency: 'GBP' },
  availability: 'in_stock',
  confidence: 'high',
  source: 'user_observed',
  observedAt: '2026-12-22T10:00:00.000Z',
  ...over,
});
