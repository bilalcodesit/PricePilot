// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LiveError, createMemoryStore, type DetectedProduct, type LiveClient, type LiveListingView } from '@pricepilot/shared';
import { createFakeAccount } from '@pricepilot/cloud/testing';
import { AccountProvider, StoreProvider } from '@pricepilot/ui';
import { POLL_MS } from '../hooks/useTrackedProducts';
import { Popup } from '../popup/Popup';
import { installFakeChrome, kettle } from '../testing/fakeChrome';
import { listing, product, reading } from '../testing/fakeLive';
import { SidePanel } from './SidePanel';

const MPN = { mpn: 'TWK-8611' };
const BLOCKED = { kind: 'blocked', until: '2026-12-23T14:05:00.000Z' } as const;
const own = (over: Partial<LiveListingView> = {}) => listing('own', 'currys', { url: kettle().url, match: 'reference', problem: BLOCKED, ...over });
const scan = (over: Partial<LiveListingView> = {}) => listing('scan', 'scan', { latest: reading(5999, { identifiers: MPN }), ...over });

let chromeFake: ReturnType<typeof installFakeChrome>;
let visibility: DocumentVisibilityState;
beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-22T12:00:00.000Z') });
  vi.stubEnv('VITE_PRICEPILOT_MODE', 'live');
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  chromeFake = installFakeChrome();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const wait = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const text = () => document.body.textContent ?? '';

async function open(client: Partial<LiveClient>, page: DetectedProduct = kettle({ identifiers: MPN }), app = <SidePanel client={client as LiveClient} />) {
  await chromeFake.showPage({ status: 'product', product: page });
  const shown = render(
    <AccountProvider account={createFakeAccount({ status: 'unavailable' })}>
      <StoreProvider store={createMemoryStore({})}>{app}</StoreProvider>
    </AccountProvider>,
  );
  await wait(10);
  return shown;
}
const tracking = (...listings: LiveListingView[]) => ({ listProducts: vi.fn(async () => [product(listings)]) });
const press = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
  await wait();
};

describe('comparing the open page with other shops', () => {
  it('shows the best other price with its shop, stock, time and source, and keeps the page price apart', async () => {
    await open(tracking(own(), scan()));
    expect(screen.getByRole('heading', { name: 'Other shops' })).toBeTruthy();
    expect(screen.getByRole('listitem').textContent).toMatch(/Scan.*In stock.*checked 1 hour ago.*£59\.99.*Best other price.*Delivery unknown/);
    expect(text()).toContain('Scan is £5.00 cheaper than this page, before delivery.');
    expect(screen.getAllByText('Seen on page')).toHaveLength(1);
    expect(screen.getAllByText('Read from shop')).toHaveLength(1);
    expect(document.querySelectorAll('.bg-ticket')).toHaveLength(1);
  });

  it('explains that this shop blocking the server does not affect the price on the page', async () => {
    await open(tracking(own(), scan()));
    expect(text()).toMatch(/Currys doesn't allow PricePilot to read its pages\. We won't try to get round that, and we'll leave it alone until 23 Dec, \d\d:05\. That doesn't affect the Currys price above/);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each<[string, Partial<LiveListingView>, RegExp]>([
    ['blocked', { latest: null, problem: BLOCKED }, /Scan doesn't allow PricePilot.*until 23 Dec/],
    ['unreadable', { latest: null, problem: { kind: 'unreadable', reason: 'ambiguous_price', at: '2026-12-22T11:00:00.000Z' } }, /more than one possible price/],
    ['failed, with an earlier price', { problem: { kind: 'failed', reason: 'timeout', at: '2026-12-22T11:30:00.000Z' } }, /£59\.99.*took too long.*last price we read/],
    ['not confirmed', { latest: reading(100) }, /Not confirmed as the same product, so not compared/],
    ['stale', { latest: reading(100, { identifiers: MPN, checkedAt: '2026-12-20T11:00:00.000Z' }) }, /2 days ago.*More than a day old, so not compared/],
    ['checking', { latest: null, checking: true }, /Checking now/],
    ['never checked', { latest: null }, /Not checked yet/],
  ])('shows a shop that is %s', async (_n, over, said) => {
    await open({ ...tracking(own(), scan(over)), getProduct: async () => product([own(), scan(over)]) });
    expect(screen.getByRole('listitem').textContent).toMatch(said);
    if (!/earlier price/.test(_n)) expect(text()).not.toMatch(/cheaper|Best other price/);
  });

  it('stops comparing prices that go out of date while the panel is left open', async () => {
    await open(tracking(own(), scan()));
    expect(text()).toContain('Best other price');
    await wait(24 * 60 * 60_000);
    expect(text()).toContain('More than a day old, so not compared');
    expect(text()).not.toContain('Best other price');
    expect(text()).not.toContain('cheaper');
  });

  it('says when there is nothing to compare yet', async () => {
    await open(tracking(own()));
    expect(text()).toContain('Nothing to compare yet');
    expect(screen.queryByRole('button', { name: 'Refresh prices' })).toBeNull();
  });

  it('adds the page only when asked, by its address', async () => {
    const addProduct = vi.fn(async () => product([own()]));
    await open({ listProducts: async () => [], addProduct });
    expect(addProduct).not.toHaveBeenCalled();
    await press('Compare with other shops');
    expect(addProduct.mock.calls).toEqual([[kettle().url]]);
    expect(text()).toContain('Nothing to compare yet');
  });

  it('shows a product added in another window in the meantime instead of an error', async () => {
    const listProducts = vi.fn().mockResolvedValueOnce([]).mockResolvedValue([product([own(), scan()])]);
    await open({ listProducts, addProduct: async () => { throw new LiveError('already_added', 'Already added.'); } });
    await press('Compare with other shops');
    expect(text()).toContain('£59.99');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows why adding failed and still offers it', async () => {
    await open({ listProducts: async () => [], addProduct: async () => { throw new LiveError('limit_reached', 'You can track 50 products.'); } });
    await press('Compare with other shops');
    expect(screen.getByRole('alert').textContent).toContain('You can track 50 products.');
    expect(screen.getByRole('button', { name: 'Compare with other shops' })).toBeTruthy();
  });

  it('says how to start the server, keeps the page price, and recovers', async () => {
    const listProducts = vi.fn().mockRejectedValueOnce(new LiveError('not_running', 'x')).mockResolvedValue([product([own(), scan()])]);
    await open({ listProducts });
    expect(text()).toContain("The price server isn't running");
    expect(text()).toContain('npm.cmd run server');
    expect(text()).toContain('fakeextensionid');
    expect(text()).toContain('£64.99');
    await wait(60_000);
    expect(listProducts).toHaveBeenCalledTimes(1);
    await press('Try again');
    expect(text()).toContain('£59.99');
  });
});

describe('moving between the page and the comparison', () => {
  it('opens the same product in full, inside the panel', async () => {
    const view = product([own(), scan()]);
    await open({ listProducts: async () => [view], getProduct: vi.fn(async () => view), status: async () => ({ ok: true, dailyChecks: true, shops: [] }) });
    await press('See details');
    expect(screen.getByRole('tab', { name: 'Compare (1)' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('button', { name: 'All products' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Compare (1)' }));
    await wait();
    expect(screen.getByRole('heading', { name: "Products you're comparing" })).toBeTruthy();
  });

  it('offers to add this page when only its codes match a product being compared', async () => {
    const addListing = vi.fn(async () => product([scan({ match: 'reference' }), own()]));
    await open({ ...tracking(scan({ match: 'reference' })), addListing });
    expect(text()).toContain("You're already comparing this product, but not at Currys.");
    expect(text()).toContain('Scan is £5.00 cheaper than this page');
    await press('Add this Currys page');
    expect(addListing.mock.calls).toEqual([['p1', kettle().url]]);
    expect(screen.queryByRole('button', { name: 'Add this Currys page' })).toBeNull();
  });

  it('counts the products even when no product page is open', async () => {
    const listProducts = vi.fn(async () => [product([own()]), product([scan()], 'p2')]);
    await chromeFake.showPage(null);
    render(
      <AccountProvider account={createFakeAccount({ status: 'unavailable' })}>
        <StoreProvider store={createMemoryStore({})}><SidePanel client={{ listProducts } as unknown as LiveClient} /></StoreProvider>
      </AccountProvider>,
    );
    await wait(10);
    expect(screen.getByRole('tab', { name: 'Compare (2)' })).toBeTruthy();
    expect(listProducts).toHaveBeenCalledTimes(1);
  });
});

describe('asking the server again', () => {
  const checking = product([own({ problem: null, checking: true }), scan({ checking: true })]);

  it('asks while a check is under way and stops when it is done', async () => {
    const getProduct = vi.fn().mockResolvedValueOnce(checking).mockResolvedValue(product([own(), scan()]));
    await open({ ...tracking(own(), scan()), refreshProduct: vi.fn(async () => checking), getProduct });
    await wait(60_000);
    expect(getProduct).not.toHaveBeenCalled();
    await press('Refresh prices');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Checking…' }).disabled).toBe(true);
    await wait(POLL_MS);
    await wait(POLL_MS);
    expect(getProduct).toHaveBeenCalledTimes(2);
    await wait(60_000);
    expect(getProduct).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: 'Refresh prices' })).toBeTruthy();
  });

  it('stops while hidden, looks again on return, and stops when closed', async () => {
    const getProduct = vi.fn(async () => checking);
    const listProducts = vi.fn(async () => [checking]);
    const { unmount } = await open({ listProducts, getProduct });
    const show = (v: DocumentVisibilityState) => act(async () => { visibility = v; document.dispatchEvent(new Event('visibilitychange')); });
    await show('hidden');
    await wait(60_000);
    expect(getProduct).not.toHaveBeenCalled();
    await show('visible');
    expect(listProducts).toHaveBeenCalledTimes(2);
    await wait(POLL_MS);
    expect(getProduct).toHaveBeenCalledTimes(1);
    unmount();
    await wait(60_000);
    expect(getProduct).toHaveBeenCalledTimes(1);
  });
});

describe('who may use the server', () => {
  const never = new Proxy({} as LiveClient, { get: () => { throw new Error('used the price server'); } });
  it('is never used in demo mode', async () => {
    vi.stubEnv('VITE_PRICEPILOT_MODE', 'demo');
    await open(never);
    expect(text()).toContain("aren't connected yet");
    expect(text()).not.toMatch(/Other shops|server/);
  });
  it('is not used by Compare in demo mode, even if that tab was asked for', async () => {
    vi.stubEnv('VITE_PRICEPILOT_MODE', 'demo');
    await chromeFake.session.set({ panelTab: 'compare' });
    await open(never);
    expect(screen.queryByRole('tab', { name: /compare/i })).toBeNull();
    expect(screen.getByRole('tab', { name: 'This page' }).getAttribute('aria-selected')).toBe('true');
  });
  it('is not used by the popup, which points to the side panel', async () => {
    await open(never, kettle(), <Popup />);
    expect(text()).toContain('Keep PricePilot open beside the page to compare this with other shops.');
  });
});

describe('settings', () => {
  const CHECKS = 'Check prices once a day';
  const NOTIFY = 'Notify me when a price reaches my target';
  const status = (dailyChecks: boolean) => ({ ok: true as const, dailyChecks, shops: [] });
  const settings = async (client: Partial<LiveClient>) => {
    await open({ listProducts: async () => [], ...client });
    await press('Settings');
  };
  const isOn = (name: string) => screen.getByRole('switch', { name }).getAttribute('aria-checked');
  const flip = async (name: string) => {
    const it = screen.getByRole('switch', { name });
    it.focus();
    fireEvent.click(it);
    await wait();
  };

  it('switches the daily check off and on at the server', async () => {
    const setDailyChecks = vi.fn(async (on: boolean) => status(on));
    await settings({ status: async () => status(true), setDailyChecks });
    expect(isOn(CHECKS)).toBe('true');
    expect(text()).toContain("Only while the price server is running, and only for products you've added.");
    expect(text()).toContain("it's left alone until you press Refresh prices");
    await flip(CHECKS);
    expect(isOn(CHECKS)).toBe('false');
    await flip(CHECKS);
    expect(isOn(CHECKS)).toBe('true');
    expect(setDailyChecks.mock.calls).toEqual([[false], [true]]);
  });

  it('leaves the daily check as it was when saving fails', async () => {
    await settings({ status: async () => status(true), setDailyChecks: async () => { throw new LiveError('server_error', 'Your disk is full.'); } });
    await flip(CHECKS);
    expect(isOn(CHECKS)).toBe('true');
    expect(screen.getByRole('alert').textContent).toContain('Your disk is full.');
  });

  it("shows no made-up state while the server isn't running, and recovers", async () => {
    const stopped = new LiveError('not_running', 'x');
    const read = vi.fn().mockRejectedValueOnce(stopped).mockRejectedValueOnce(stopped).mockResolvedValue(status(false));
    await settings({ status: read });
    expect(screen.queryByRole('switch', { name: CHECKS })).toBeNull();
    expect(text()).toContain("The price server isn't running, so this can't be changed just now.");
    // The other one is kept in the browser.
    expect(isOn(NOTIFY)).toBe('true');
    await press('Try again');
    expect(text()).toContain('Still no luck.');
    await press('Try again');
    expect(isOn(CHECKS)).toBe('false');
    expect(document.activeElement).toBe(screen.getByRole('switch', { name: CHECKS }));
  });

  it('says so if the server stops before a change, without losing the focus', async () => {
    await settings({ status: async () => status(true), setDailyChecks: async () => { throw new LiveError('not_running', 'x'); } });
    await flip(CHECKS);
    expect(screen.queryByRole('switch', { name: CHECKS })).toBeNull();
    expect(text()).toContain("this can't be changed just now");
    expect(document.activeElement?.textContent).toBe('Try again');
    await press('Try again');
    expect(isOn(CHECKS)).toBe('true');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the notification setting in this browser', async () => {
    await settings({ status: async () => status(true) });
    await flip(NOTIFY);
    expect(isOn(NOTIFY)).toBe('false');
    expect(chromeFake.local.data.notificationPrefs).toEqual({ browser: false, email: false });
    vi.spyOn(chromeFake.local, 'set').mockRejectedValue(new Error('No space left.'));
    await flip(NOTIFY);
    expect(isOn(NOTIFY)).toBe('false');
    expect(screen.getByRole('alert').textContent).toContain('No space left.');
  });

  it("says so when the notification setting can't be read", async () => {
    const get = chromeFake.local.get;
    vi.spyOn(chromeFake.local, 'get').mockImplementation(async (key) => {
      if (key === 'notificationPrefs') throw new Error('broken');
      return get(key);
    });
    await settings({ status: async () => status(true) });
    expect(screen.queryByRole('switch', { name: NOTIFY })).toBeNull();
    expect(text()).toContain("We couldn't read this setting");
  });

  it('says that clearing saved data resets the notification setting', async () => {
    await chromeFake.local.set({ notificationPrefs: { browser: false, email: false } });
    await settings({ status: async () => status(true) });
    await press('Clear saved data');
    expect(text()).toContain('your notification setting');
    await press('Yes, remove');
    expect(text()).toContain('Notifications are on again.');
    expect(isOn(NOTIFY)).toBe('true');
  });
});
