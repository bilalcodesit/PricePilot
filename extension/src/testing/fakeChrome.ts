import type { DetectedProduct, PageDetection } from '@pricepilot/shared';

/** Just enough of `chrome` for component tests: storage, one active tab, and windows. */
export function installFakeChrome() {
  type Listener = (changes: Record<string, { newValue?: unknown }>, area: string) => void;
  const listeners = new Set<Listener>();
  const area = (name: string) => {
    const data: Record<string, unknown> = {};
    const emit = (changes: Record<string, { newValue?: unknown }>) => [...listeners].forEach((l) => l(changes, name));
    return {
      data,
      get: async (key: string) => (key in data ? { [key]: data[key] } : {}),
      set: async (values: Record<string, unknown>) => {
        Object.assign(data, values);
        emit(Object.fromEntries(Object.entries(values).map(([k, newValue]) => [k, { newValue }])));
      },
      remove: async (key: string) => {
        delete data[key];
        emit({ [key]: {} });
      },
      clear: async () => {
        const keys = Object.keys(data);
        keys.forEach((key) => delete data[key]);
        emit(Object.fromEntries(keys.map((key) => [key, {}])));
      },
      setAccessLevel: async (_: { accessLevel: string }) => {},
    };
  };
  const local = area('local');
  const session = area('session');
  const event = { addListener() {}, removeListener() {} };
  (globalThis as { chrome?: unknown }).chrome = {
    storage: {
      local,
      session,
      onChanged: { addListener: (l: Listener) => listeners.add(l), removeListener: (l: Listener) => listeners.delete(l) },
    },
    runtime: { id: 'fakeextensionid' },
    tabs: { query: async () => [{ id: 1 }], onActivated: event },
    windows: { getCurrent: async () => ({ id: 1 }) },
    sidePanel: { open: async () => {} },
  };
  return {
    local,
    session,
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
