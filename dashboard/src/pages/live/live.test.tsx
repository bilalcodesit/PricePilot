// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { LiveError, STORAGE_KEYS, normaliseWatchlist, type FetchFailure, type UnreadableReason } from '@pricepilot/shared';
import { formatDayTime } from '../../live/wording';
import { NOT_RUNNING, createFakeLiveClient, hoursAgo, hoursAhead, listing, product } from '../../test/live';
import { KETTLE, KETTLE_ID, SONY_ID, renderApp, saved, storeWith } from '../../test/render';

vi.mock('../../config', () => ({ DATA_MODE: 'live' }));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
const setHidden = (hidden: boolean) => Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
beforeEach(() => setHidden(false));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const free = { deliveryCost: { amount: 0, currency: 'GBP' as const } };
const pounds = (amount: number) => ({ deliveryCost: { amount, currency: 'GBP' as const } });
const scan = listing('scan', { price: 39599, match: 'reference', latest: free });
const overclockers = listing('overclockers', { price: 39995, latest: free });
const blocked = (shop: 'currys' | 'argos') => listing(shop, { problem: { kind: 'blocked', until: hoursAhead(20) } });
const body = () => document.body.textContent ?? '';
const tickets = () => document.querySelectorAll('.bg-ticket').length;
const section = async (name: string) => (await screen.findByRole('heading', { name })).closest('.bg-surface') as HTMLElement;
/** The shop on the ticket, under this label. */
const bestNow = (label: string) => screen.getByText(label, { selector: 'p' }).nextElementSibling!.querySelector('p')!.textContent;
const best = async (label: string) => (await screen.findByText(label, { selector: 'p' })) && bestNow(label);
const show = (...listings: Parameters<typeof product>[1]) => {
  const client = createFakeLiveClient([product('p1', listings)]);
  return { client, ...renderApp('/products/p1', { client }) };
};

describe('a product compared', () => {
  it('ranks confirmed prices, each with its shop, stock, time and source, and one yellow ticket', async () => {
    show(overclockers, scan);
    const card = await section('Prices compared');
    const rows = within(card).getAllByRole('listitem');
    expect(rows.map((r) => within(r).getByRole('link').textContent)).toEqual(['Scan', 'Overclockers UK']);
    for (const [row, l] of [[rows[0]!, scan], [rows[1]!, overclockers]] as const) {
      expect(row.textContent).toContain('In stock');
      expect(row.textContent).toContain(`checked ${formatDayTime(l.latest!.checkedAt)}`);
      expect(within(row).getByText('Read from shop')).toBeTruthy();
    }
    expect(rows[1]!.textContent).toContain('£3.96 more');
    expect(bestNow('Best price')).toBe('Scan');
    expect(tickets()).toBe(1);
  });

  it('includes known delivery in the total', async () => {
    show(listing('scan', { price: 10000, match: 'reference', latest: pounds(499) }), listing('overclockers', { price: 10200, latest: free }));
    expect(await best('Best price')).toBe('Overclockers UK');
    expect(body()).toContain('£104.99');
    expect(body()).toContain('Includes £4.99 delivery');
  });

  it('never calls unknown delivery free, and compares before delivery', async () => {
    show(listing('scan', { price: 39599, match: 'reference' }), listing('overclockers', { price: 39995, latest: pounds(499) }));
    expect(await best('Best price before delivery')).toBe('Scan');
    expect(body()).toContain('Delivery cost unknown');
    expect(body()).toContain('Plus £4.99 delivery');
    expect(body()).not.toMatch(/free/i);
  });

  it('keeps unconfirmed pages apart, explained and unranked even when cheaper', async () => {
    show(scan, listing('overclockers', { price: 100, match: 'unconfirmed', latest: { title: 'ACME Drive 1TB' } }));
    const card = await section('Not confirmed as the same product');
    expect(card.textContent).toContain("aren't ranked");
    expect(card.textContent).toContain('ACME Drive 1TB');
    expect(card.textContent).toContain('£1.00');
    expect(bestNow('Only confirmed price')).toBe('Scan');
  });

  it('explains when the first shop, which the rest are matched against, was never read', async () => {
    show({ ...blocked('currys'), match: 'reference' }, listing('scan', { price: 39599, match: 'unconfirmed' }));
    const card = await section('Not confirmed as the same product');
    expect(card.textContent).toContain("If you don't need Currys, remove it");
    expect(card.textContent).not.toContain("These don't");
    expect(tickets()).toBe(0);
  });

  it('shows a stale price without ranking it', async () => {
    show(listing('scan', { price: 39599, read: 30, match: 'reference' }));
    expect(await screen.findByText(/last confirmed price is more than a day old/i)).toBeTruthy();
    expect(body()).toContain('£395.99');
    expect(body()).toContain("so it isn't ranked");
    expect(tickets()).toBe(0);
  });

  it('has no best price when everything is out of stock', async () => {
    show(listing('scan', { price: 39599, match: 'reference', latest: { availability: 'out_of_stock' } }));
    expect(await screen.findByText('Out of stock at Scan.')).toBeTruthy();
    expect(tickets()).toBe(0);
  });

  it("doesn't call an unknown stock level in stock", async () => {
    show(listing('scan', { price: 39599, match: 'reference', latest: { availability: 'unknown' } }));
    expect(await screen.findByText(/clearly says it's in stock/i)).toBeTruthy();
    expect(tickets()).toBe(0);
  });
});

describe('shops that gave no price', () => {
  it('says calmly that every shop is blocked, until when, and offers no way round', async () => {
    show(blocked('currys'), blocked('argos'));
    expect(await screen.findByText(/Currys and Argos don't allow PricePilot to read their pages, so there's no price/)).toBeTruthy();
    const until = formatDayTime(hoursAhead(20));
    expect(body()).toContain(`We won't try to get round that, and we'll leave it alone until ${until}.`);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the last good price when a later check is blocked', async () => {
    show({ ...scan, problem: { kind: 'blocked', until: hoursAhead(20) } });
    expect(await best('Only confirmed price')).toBe('Scan');
    expect(body()).toContain('The price shown is from the last check that worked.');
  });

  const unreadable: Record<UnreadableReason, RegExp> = {
    no_product_data: /couldn't find product details on Scan's page/,
    product_mismatch: /was for a different product, or one that isn't new/,
    ambiguous_price: /more than one possible price, and we don't guess/,
    invalid_price: /didn't show a price we could read/,
  };
  it.each(Object.entries(unreadable))('explains unreadable: %s', async (reason, text) => {
    show(listing('scan', { problem: { kind: 'unreadable', reason: reason as UnreadableReason, at: hoursAgo(1) } }));
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.getByText("We haven't been able to read a price yet.")).toBeTruthy();
  });

  const failed: Record<FetchFailure, RegExp> = {
    unsupported_url: /isn't a page PricePilot can open/,
    robots_disallowed: /asks automated tools not to read this page/,
    robots_unreadable: /couldn't read Scan's rules/,
    bad_redirect: /an address we won't follow/,
    not_found: /says this page no longer exists/,
    not_html: /opens a file, not a product page/,
    too_large: /too big to read safely/,
    timeout: /took too long to answer/,
    server_error: /website had a problem/,
    network_error: /check your internet connection/i,
    storage_error: /couldn't use its own saved files/,
  };
  it.each(Object.entries(failed))('explains failed: %s', async (reason, text) => {
    show(listing('scan', { problem: { kind: 'failed', reason: reason as FetchFailure, at: hoursAgo(1) } }));
    expect(await screen.findByText(text)).toBeTruthy();
  });
});

describe('the server', () => {
  it.each(['/', '/products', '/products/p1', '/history'])("says what to type when it isn't running: %s", async (path) => {
    const client = createFakeLiveClient([product('p1', [scan])]);
    client.failure = NOT_RUNNING;
    const { user } = renderApp(path, { client });
    expect(await screen.findByText('npm.cmd run server')).toBeTruthy();
    const again = screen.getByRole('button', { name: 'Try again' });
    await user.click(again);
    expect(await screen.findByText("It still isn't running.")).toBeTruthy();
    expect(document.activeElement).toBe(again);
    client.failure = null;
    await user.click(again);
    expect(await screen.findByText('ACME Drive 2TB', { selector: 'a, h1' })).toBeTruthy();
    expect(screen.queryByText('npm.cmd run server')).toBeNull();
  });

  it('keeps prices on screen if it stops', async () => {
    const { client, user } = show(scan);
    await best('Only confirmed price');
    client.failure = NOT_RUNNING;
    await user.click(screen.getByRole('button', { name: 'Refresh prices' }));
    expect(await screen.findByText(/prices below may be out of date/i)).toBeTruthy();
    expect(bestNow('Only confirmed price')).toBe('Scan');
  });

  it('shows a spinner until it answers', () => {
    renderApp('/products', { client: createFakeLiveClient([], { listProducts: () => new Promise(() => {}) }) });
    expect(screen.getByRole('status', { name: 'Loading your products' })).toBeTruthy();
  });

  it("says when it doesn't know a product", async () => {
    renderApp('/products/gone', { client: createFakeLiveClient() });
    expect(await screen.findByRole('heading', { name: 'Product not found' })).toBeTruthy();
  });
});

describe('adding, refreshing and removing', () => {
  it('adds a pasted page and keeps focus in the box', async () => {
    const client = createFakeLiveClient();
    const { user } = renderApp('/products', { client });
    const box = await screen.findByLabelText("Paste a product page's address");
    expect(screen.getByText('No products yet')).toBeTruthy();
    await user.type(box, 'www.scan.co.uk/products/acme-drive{Enter}');
    expect(await screen.findByText(/checking the page now/i)).toBeTruthy();
    expect(client.calls).toContain('addProduct https://www.scan.co.uk/products/acme-drive');
    expect(screen.getByRole('link', { name: 'Product from Scan, not read yet' })).toBeTruthy();
    expect(document.activeElement).toBe(box);
    expect((box as HTMLInputElement).value).toBe('');
  });

  it.each([
    ['https://www.amazon.co.uk/dp/B000', /can only read pages from Currys, Argos, Scan and Overclockers UK/],
    ['https://www.scan.co.uk.evil.example/x', /can only read pages from/],
    ['http://www.scan.co.uk/products/x', /start with https/],
    ['', /paste the address/i],
  ])('refuses %s without asking the server', async (url, message) => {
    const client = createFakeLiveClient();
    const { user } = renderApp('/products', { client });
    const box = await screen.findByLabelText("Paste a product page's address");
    if (url) await user.type(box, url);
    await user.click(screen.getByRole('button', { name: 'Add product' }));
    expect(screen.getByText(message)).toBeTruthy();
    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(client.calls.some((c) => c.startsWith('add'))).toBe(false);
  });

  it("shows the server's reason next to the box", async () => {
    const client = createFakeLiveClient([], {
      addProduct: () => Promise.reject(new LiveError('already_added', "You're already tracking that page.")),
    });
    const { user } = renderApp('/products', { client });
    await user.type(await screen.findByLabelText("Paste a product page's address"), 'https://www.scan.co.uk/a{Enter}');
    expect(await screen.findByText("You're already tracking that page.")).toBeTruthy();
  });

  it('adds another shop to a product', async () => {
    const { client, user } = show(scan);
    await user.type(await screen.findByLabelText(/another shop's page/i), 'https://www.argos.co.uk/product/1{Enter}');
    expect(await screen.findByText('Waiting to be checked')).toBeTruthy();
    expect(client.calls).toContain('addListing p1 https://www.argos.co.uk/product/1');
    expect(bestNow('Only confirmed price')).toBe('Scan');
  });

  it('asks before removing a product; Escape backs out', async () => {
    const { client, user } = show(scan);
    const remove = await screen.findByRole('button', { name: 'Remove this product' });
    remove.focus();
    await user.keyboard('{Enter}');
    expect(document.activeElement?.textContent).toBe('Keep it');
    await user.keyboard('{Escape}');
    expect(document.activeElement?.textContent).toBe('Remove this product');
    expect(client.products).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Remove this product' }));
    await user.click(screen.getByRole('button', { name: 'Yes, remove' }));
    expect(await screen.findByText('Removed ACME Drive 2TB.')).toBeTruthy();
    expect(screen.getByTestId('address').textContent).toBe('/products');
    expect(document.activeElement?.tagName).toBe('H1');
  });

  it('removes a shop, and the product with its last one', async () => {
    const { user } = show(scan, overclockers);
    await user.click(await screen.findByRole('button', { name: 'Remove Overclockers UK' }));
    await user.click(screen.getByRole('button', { name: 'Yes, remove' }));
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Overclockers UK' })).toBeNull());
    expect(document.activeElement?.tagName).toBe('H1');
    await user.click(screen.getByRole('button', { name: 'Remove Scan' }));
    expect(screen.getByText(/the product and its price history go too/i)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Yes, remove' }));
    await waitFor(() => expect(screen.getByTestId('address').textContent).toBe('/products'));
  });
});

describe('waiting for checks', () => {
  const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const asks = (c: { calls: string[] }) => c.calls.filter((x) => x === 'getProduct p1').length;
  const finish = (client: ReturnType<typeof createFakeLiveClient>, checkedAt?: string) => {
    const l = checkedAt ? { ...scan, latest: { ...scan.latest!, checkedAt } } : scan;
    client.products = [product('p1', [l])];
  };

  it('keeps old prices visible, asks gently, then stops and says what happened', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const { client } = show(scan);
    await tick(0);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh prices' }));
    await tick(0);
    expect(body()).toContain('1 page left to check');
    expect(body()).toContain('once every 10 seconds');
    expect(bestNow('Only confirmed price')).toBe('Scan');
    const before = asks(client);
    await tick(3000);
    expect(asks(client)).toBe(before + 1);
    finish(client, new Date().toISOString());
    await tick(3000);
    expect(body()).toContain('1 page read again.');
    const after = asks(client);
    await tick(60_000);
    expect(asks(client)).toBe(after);
  });

  it("doesn't claim a price kept for 6 hours was read again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const { client } = show(scan);
    await tick(0);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh prices' }));
    await tick(0);
    finish(client);
    await tick(3000);
    expect(body()).toContain('1 page kept as it was: we read a page at most once every 6 hours.');
    expect(body()).not.toContain('read again');
    expect(body()).toContain(formatDayTime(scan.latest!.checkedAt));
  });

  it('stops while the tab is hidden and when the page is left', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const { client } = show({ ...scan, checking: true });
    await tick(0);
    setHidden(true);
    fireEvent(document, new Event('visibilitychange'));
    const hidden = asks(client);
    await tick(30_000);
    expect(asks(client)).toBe(hidden);
    setHidden(false);
    fireEvent(document, new Event('visibilitychange'));
    await tick(0);
    expect(asks(client)).toBe(hidden + 1);
    await tick(3000);
    expect(asks(client)).toBe(hidden + 2);
    cleanup();
    await tick(30_000);
    expect(asks(client)).toBe(hidden + 2);
  });

  it('asks again when the tab is shown, even if nothing was being checked', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const { client } = show(scan);
    await tick(0);
    const before = asks(client);
    fireEvent(document, new Event('visibilitychange'));
    await tick(0);
    expect(asks(client)).toBe(before + 1);
  });

  it('stops comparing a price that goes out of date while the page is left open', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const { client } = show(scan);
    await tick(0);
    expect(bestNow('Only confirmed price')).toBe('Scan');
    client.products = [product('p1', [{ ...scan, stale: true }])];
    await tick(10 * 60_000);
    expect(body()).toContain('The last confirmed price is more than a day old.');
    expect(tickets()).toBe(0);
  });

  it('says when the best price could not be checked again', async () => {
    show({ ...scan, problem: { kind: 'failed', reason: 'timeout', at: hoursAgo(0) } });
    expect(await screen.findByText(/We couldn't check it again since/)).toBeTruthy();
  });

  it('gives the real reason a page that just failed was not tried again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const timedOut = listing('scan', { problem: { kind: 'failed', reason: 'timeout', at: hoursAgo(0) } });
    const { client } = show(timedOut);
    await tick(0);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh prices' }));
    await tick(0);
    client.products = [product('p1', [timedOut])];
    await tick(3000);
    expect(body()).toContain('1 page not tried again yet: after a problem, we wait at least 15 minutes.');
    expect(body()).not.toContain('6 hours.');
  });
});

describe('the other screens', () => {
  it('Overview shows products and which shops are left alone, with no ticket', async () => {
    const client = createFakeLiveClient([product('p1', [scan])]);
    client.shops[0]!.blockedUntil = hoursAhead(20);
    renderApp('/', { client });
    expect(await screen.findByRole('link', { name: 'ACME Drive 2TB' })).toBeTruthy();
    expect(await screen.findByText(/^Doesn't allow PricePilot. Left alone until/)).toBeTruthy();
    expect(tickets()).toBe(0);
  });

  it("Overview doesn't claim a shop is fine when its record can't be read", async () => {
    const client = createFakeLiveClient([product('p1', [scan])]);
    client.shops[0]!.blockedUntil = 'unknown';
    renderApp('/', { client });
    expect(await screen.findByText(/^We can't tell if it has turned PricePilot away/)).toBeTruthy();
  });

  it('History shows the lowest confirmed price recorded', async () => {
    const history = [{ date: '2026-12-01', price: 41000 }, { date: '2026-12-02', price: 39599 }];
    renderApp('/history', { client: createFakeLiveClient([product('p1', [scan], { history })]) });
    expect(await screen.findByText('Lowest, on 2 Dec 2026')).toBeTruthy();
    expect(screen.getByText('Read from shop')).toBeTruthy();
    expect(body()).toContain('▼ £14.01');
  });

  it.each(['/watchlist', '/alerts'])('%s shows real saved products and mentions hidden samples', async (path) => {
    const target = { targetPrice: 25000, alertActive: true };
    const store = storeWith(saved(KETTLE_ID, { detected: KETTLE, ...target }), saved(SONY_ID, target));
    renderApp(path, { store });
    expect(await screen.findByRole('link', { name: /acme kettle/i })).toBeTruthy();
    expect(body()).not.toMatch(/sony|unavailable/i);
    expect(screen.getByText("1 sample product saved in demo mode isn't shown here.")).toBeTruthy();
    expect(normaliseWatchlist(await store.get(STORAGE_KEYS.watchlist))).toHaveLength(2);
  });

  it.each(['/', '/products', '/watchlist', '/alerts', '/history', '/settings'])('%s has no out-of-date live wording or samples', async (path) => {
    renderApp(path);
    await act(async () => {});
    expect(body()).not.toMatch(/authorised|isn't connected|demo mode uses|browse products/i);
  });
});
