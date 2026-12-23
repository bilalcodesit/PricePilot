import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MAX_PAGE_BYTES, USER_AGENT, createPageFetcher } from './index';

// No shop is contacted here: `shop` stands in for them, and time is pretend.
// Every page below is a hand-written stand-in, not a real shop page.
const SCAN = 'https://www.scan.co.uk';
const OCUK = 'https://www.overclockers.co.uk';
const A = `${SCAN}/products/a`;
const B = `${SCAN}/products/b`;
const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const START = Date.parse('2026-12-22T12:00:00Z');

type Reply = () => Response | Promise<Response>;
let dir: string;
let clock: number;
let calls: { url: string; at: number; end: number; init: RequestInit }[];
let pages: Record<string, Reply>;
let busy: Record<string, number>;
let overlapped: boolean;
let warnings: string[];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pricepilot-fetch-'));
  clock = START;
  calls = [];
  warnings = [];
  busy = {};
  overlapped = false;
  pages = { [`${SCAN}/robots.txt`]: robots(), [`${OCUK}/robots.txt`]: robots(), [A]: html('page A'), [B]: html('page B') };
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const reply = (body: BodyInit | null, status = 200, headers: Record<string, string> = {}): Reply => () =>
  new Response(body, { status, headers });
const html = (body: BodyInit, status = 200, headers = {}) =>
  reply(body, status, { 'content-type': 'text/html; charset=utf-8', ...headers });
const robots = (text = 'User-agent: *\nDisallow: /private') => reply(text, 200, { 'content-type': 'text/plain' });
const redirect = (to: string, status = 301) => reply(null, status, { location: to });

/** Takes one pretend second per request. */
const shop = (async (input: string, init: RequestInit) => {
  const host = new URL(input).hostname;
  const call = { url: input, at: clock, end: 0, init };
  calls.push(call);
  busy[host] = (busy[host] ?? 0) + 1;
  if (busy[host]! > 1) overlapped = true;
  await new Promise((r) => setImmediate(r));
  clock += SEC;
  call.end = clock;
  busy[host]!--;
  const page = pages[input];
  if (!page) throw new TypeError(`no stand-in for ${input}`);
  return page();
}) as typeof fetch;

const make = (extra: Partial<Parameters<typeof createPageFetcher>[0]> = {}) =>
  createPageFetcher({
    dataDir: dir,
    fetch: shop,
    now: () => clock,
    sleep: async (ms) => void (clock += ms),
    warn: (m) => warnings.push(m),
    ...extra,
  });
const asked = () => calls.map((c) => c.url);
const gaps = () => calls.slice(1).map((c, i) => c.at - calls[i]!.end);
const failed = (reason: string) => expect.objectContaining({ status: 'failed', reason });
const stateFile = () => join(dir, 'fetcher', 'scan.json');

it('reads robots.txt first, then the page, and says who it is', async () => {
  expect(await make().fetchPage(`${A}#reviews`)).toEqual({
    status: 'ok',
    html: 'page A',
    finalUrl: A,
    fetchedAt: new Date(clock).toISOString(),
    fromCache: false,
  });
  expect(asked()).toEqual([`${SCAN}/robots.txt`, A]);
  for (const { init } of calls) {
    expect(init).toMatchObject({ redirect: 'manual', credentials: 'omit' });
    const sent = new Headers(init.headers);
    expect(sent.get('user-agent')).toBe(USER_AGENT);
    expect(sent.has('cookie')).toBe(false);
  }
  expect(USER_AGENT).toMatch(/^PricePilot/);
  expect(USER_AGENT).not.toMatch(/mozilla|chrome/i);
});

describe('addresses', () => {
  it.each([
    'http://www.scan.co.uk/products/a',
    'https://www.scan.co.uk:8443/products/a',
    'https://me:secret@www.scan.co.uk/products/a',
    'https://me@www.scan.co.uk/products/a',
    'https://www.amazon.co.uk/dp/B000000000',
    'https://scan.co.uk.evil.example/a',
    'https://evilscan.co.uk/a',
    'https://127.0.0.1/a',
    'https://localhost/a',
    'file:///c:/secret.txt',
    'not a url',
    '',
    `${A}?${'x'.repeat(2050)}`,
    `${SCAN}/search?q=ssd`,
    `${SCAN}/%73earch?q=ssd`,
    `${SCAN}/a/../Search/`,
    'https://www.argos.co.uk/search/ssd/',
    `${OCUK}/on/demandware.store/Sites-Overclockers-UK-Site/en_GB/Search-Show?q=ssd`,
  ])('never asks for %s', async (url) => {
    expect(await make().fetchPage(url)).toEqual(failed('unsupported_url'));
    expect(calls).toEqual([]);
  });

  it('copes with something that is not text', async () => {
    expect(await make().fetchPage(null as unknown as string)).toEqual(failed('unsupported_url'));
  });

  it('allows a product whose name starts with "search"', async () => {
    pages[`${SCAN}/products/searchlight`] = html('lamp');
    expect(await make().fetchPage(`${SCAN}/products/searchlight`)).toMatchObject({ status: 'ok' });
  });
});

describe('redirects', () => {
  it('follows one within the shop, checking robots.txt and waiting again', async () => {
    pages[A] = redirect('https://scan.co.uk/moved');
    pages['https://scan.co.uk/robots.txt'] = robots();
    pages['https://scan.co.uk/moved'] = html('moved');
    expect(await make().fetchPage(A)).toMatchObject({ status: 'ok', html: 'moved', finalUrl: 'https://scan.co.uk/moved' });
    expect(asked()).toEqual([`${SCAN}/robots.txt`, A, 'https://scan.co.uk/robots.txt', 'https://scan.co.uk/moved']);
    expect(Math.min(...gaps())).toBe(10 * SEC);
  });

  it.each([
    ['another shop', `${OCUK}/a`],
    ['Amazon', 'https://www.amazon.co.uk/dp/B0'],
    ['http', 'http://www.scan.co.uk/products/b'],
    ['a private address', 'https://192.168.1.1/'],
    ['this laptop', 'http://127.0.0.1:4317/api/status'],
    ['another port', 'https://www.scan.co.uk:444/'],
    ['a search page', '/search?q=a'],
    ['itself', A],
    ['nowhere valid', 'https://['],
  ])('does not follow one to %s', async (_name, to) => {
    pages[A] = redirect(to);
    expect(await make().fetchPage(A)).toEqual(failed('bad_redirect'));
    expect(calls).toHaveLength(2);
  });

  it('does not follow one that robots.txt disallows', async () => {
    pages[A] = redirect('/private/x', 302);
    expect(await make().fetchPage(A)).toEqual(failed('robots_disallowed'));
    expect(calls).toHaveLength(2);
  });

  it('gives up after three, and when there is no address', async () => {
    for (let i = 0; i < 9; i++) pages[`${SCAN}/r${i}`] = redirect(`/r${i + 1}`);
    pages[B] = reply(null, 302);
    const fetcher = make();
    expect(await fetcher.fetchPage(`${SCAN}/r0`)).toEqual(failed('bad_redirect'));
    expect(asked().at(-1)).toBe(`${SCAN}/r3`);
    expect(await fetcher.fetchPage(B)).toEqual(failed('bad_redirect'));
  });

  it.each(['https://geo.captcha-delivery.com/captcha/?x=1', '/captcha'])('treats one to a CAPTCHA (%s) as a block', async (to) => {
    pages[A] = redirect(to, 302);
    expect(await make().fetchPage(A)).toMatchObject({ status: 'blocked' });
  });
});

describe('robots.txt', () => {
  it('is obeyed', async () => {
    expect(await make().fetchPage(`${SCAN}/private/x`)).toEqual(failed('robots_disallowed'));
    expect(asked()).toEqual([`${SCAN}/robots.txt`]);
  });

  it.each<[string, Reply]>([
    ['missing', reply('no', 404, { 'content-type': 'text/plain' })],
    ['a server error', reply('User-agent: *', 500, { 'content-type': 'text/plain' })],
    ['HTML', html('<h1>Hello</h1>')],
    ['an error message sent as text', robots('Service unavailable')],
    ['of no stated type', reply(new Uint8Array(3))],
    ['too large', robots(`User-agent: *\n${'#'.repeat(600 * 1024)}`)],
    ['unreachable', () => Promise.reject(new TypeError('offline'))],
    ['redirected to another site', redirect('https://example.com/robots.txt')],
  ])('means no fetch when %s, and is not asked for again straight away', async (_name, robotsReply) => {
    pages[`${SCAN}/robots.txt`] = robotsReply;
    const fetcher = make();
    expect(await fetcher.fetchPage(A)).toEqual(failed('robots_unreadable'));
    expect(await fetcher.fetchPage(B)).toEqual(failed('robots_unreadable'));
    expect(asked()).toEqual([`${SCAN}/robots.txt`]);
    clock += 15 * MIN;
    pages[`${SCAN}/robots.txt`] = robots();
    expect(await fetcher.fetchPage(A)).toMatchObject({ status: 'ok' });
  });

  it('allows everything when empty', async () => {
    pages[`${SCAN}/robots.txt`] = robots('');
    expect(await make().fetchPage(A)).toMatchObject({ status: 'ok' });
  });

  it('may redirect within the shop', async () => {
    pages[`${SCAN}/robots.txt`] = redirect('https://scan.co.uk/robots.txt');
    pages['https://scan.co.uk/robots.txt'] = robots('User-agent: PricePilot\nDisallow: /products');
    expect(await make().fetchPage(A)).toEqual(failed('robots_disallowed'));
    expect(gaps()).toEqual([10 * SEC]);
  });

  it.each([403, 429])('blocks the shop when it answers %i', async (status) => {
    pages[`${SCAN}/robots.txt`] = reply('', status);
    expect(await make().fetchPage(A)).toMatchObject({ status: 'blocked' });
    expect(calls).toHaveLength(1);
  });

  it('is not asked for again before the shop said to', async () => {
    pages[`${SCAN}/robots.txt`] = html('busy', 503, { 'retry-after': '7200' });
    await make().fetchPage(A);
    clock += HOUR;
    expect(await make().fetchPage(A)).toEqual(failed('robots_unreadable'));
    expect(calls).toHaveLength(1);
    clock += HOUR;
    await make().fetchPage(A);
    expect(calls).toHaveLength(2);
  });

  it('is kept for a day, across restarts, then read again', async () => {
    await make().fetchPage(A);
    clock += 23 * HOUR;
    await make().fetchPage(B);
    expect(asked()).toEqual([`${SCAN}/robots.txt`, A, B]);
    clock += HOUR;
    pages[`${SCAN}/robots.txt`] = robots('User-agent: *\nDisallow: /');
    expect(await make().fetchPage(A)).toEqual(failed('robots_disallowed'));
  });

  it('is read again if the clock has gone back', async () => {
    await make().fetchPage(A);
    clock -= HOUR;
    await make().fetchPage(B);
    expect(asked().filter((u) => u.endsWith('robots.txt'))).toHaveLength(2);
  });

  it('is forgotten when the shop blocks us', async () => {
    const fetcher = make();
    await fetcher.fetchPage(A);
    pages[B] = html('no', 403);
    await fetcher.fetchPage(B);
    expect(JSON.parse(await readFile(stateFile(), 'utf8')).robots).toEqual({});
  });
});

describe('waiting', () => {
  it('leaves 10 seconds between requests to a shop, one at a time, even across restarts', async () => {
    const fetcher = make();
    await Promise.all([fetcher.fetchPage(A), fetcher.fetchPage(B)]);
    pages[`${SCAN}/c`] = html('c');
    await make().fetchPage(`${SCAN}/c`);
    expect(gaps()).toEqual([10 * SEC, 10 * SEC, 10 * SEC]);
    expect(overlapped).toBe(false);
  });

  it('obeys a longer Crawl-delay, and ignores a shorter one', async () => {
    pages[`${SCAN}/robots.txt`] = robots('User-agent: *\nCrawl-delay: 30');
    await make().fetchPage(A);
    pages[`${OCUK}/robots.txt`] = robots('User-agent: *\nCrawl-delay: 1');
    pages[`${OCUK}/a`] = html('a');
    await make().fetchPage(`${OCUK}/a`);
    expect([gaps()[0], gaps()[2]]).toEqual([30 * SEC, 10 * SEC]);
  });

  it('does not visit a shop that asks for more than ten minutes', async () => {
    pages[`${SCAN}/robots.txt`] = robots('User-agent: *\nCrawl-delay: 601');
    expect(await make().fetchPage(A)).toEqual(failed('robots_disallowed'));
    expect(calls).toHaveLength(1);
  });

  it("forgets another host's Crawl-delay once its robots.txt is out of date", async () => {
    const old = 'https://m.scan.co.uk';
    pages[`${old}/robots.txt`] = robots('User-agent: *\nCrawl-delay: 3600');
    const fetcher = make();
    expect(await fetcher.fetchPage(`${old}/products/a`)).toEqual(failed('robots_disallowed'));
    expect(await fetcher.fetchPage(A)).toEqual(failed('robots_disallowed'));
    clock += 25 * HOUR;
    expect(await fetcher.fetchPage(A)).toMatchObject({ status: 'ok' });
    expect(Object.keys(JSON.parse(await readFile(stateFile(), 'utf8')).robots)).toEqual([SCAN]);
  });

  it('waits again if a timer goes off early', async () => {
    await make({ sleep: async (ms) => void (clock += Math.ceil(ms / 2)) }).fetchPage(A);
    expect(gaps()[0]).toBeGreaterThanOrEqual(10 * SEC);
  });

  it('waits in full if the clock goes back, before or during the wait', async () => {
    const slept: number[] = [];
    const sleep = async (ms: number) => {
      slept.push(ms);
      clock += slept.length === 1 ? -HOUR : ms;
    };
    await make({ sleep }).fetchPage(A);
    expect(slept).toEqual([10 * SEC, 10 * SEC]);
    clock -= HOUR;
    await make({ sleep }).fetchPage(B);
    expect(slept.slice(2)).toEqual([10 * SEC, 10 * SEC]);
  });

  it('does not hold one shop up for another', async () => {
    pages[`${OCUK}/a`] = html('a');
    let release = () => {};
    const held = new Promise<void>((r) => (release = r));
    pages[`${SCAN}/robots.txt`] = () => held.then(robots());
    const fetcher = make();
    const slow = fetcher.fetchPage(A);
    expect(await fetcher.fetchPage(`${OCUK}/a`)).toMatchObject({ status: 'ok' });
    release();
    expect(await slow).toMatchObject({ status: 'ok' });
  });

  it('saves the time before sending, so stopping mid-request still counts', async () => {
    let during: { lastRequest: unknown } | null = null;
    pages[`${SCAN}/robots.txt`] = async () => {
      during = JSON.parse(await readFile(stateFile(), 'utf8'));
      return robots()();
    };
    await make().fetchPage(A);
    expect(during!.lastRequest).toEqual({ at: START, finished: false });

    // As left behind by a crash an hour ago: how long the request went on is unknown.
    const saved = JSON.parse(await readFile(stateFile(), 'utf8'));
    saved.lastRequest.finished = false;
    await writeFile(stateFile(), JSON.stringify(saved));
    clock += HOUR;
    const before = clock;
    await make().fetchPage(B);
    expect(calls.at(-1)!.at - before).toBe(10 * SEC);
  });
});

describe('saved pages', () => {
  it('are used for six hours, across restarts', async () => {
    const first = await make().fetchPage(A);
    clock += 6 * HOUR - 1;
    expect(await make().fetchPage(A)).toEqual({ ...first, fromCache: true });
    expect(calls).toHaveLength(2);
    clock += 1;
    expect(await make().fetchPage(A)).toMatchObject({ status: 'ok', fromCache: false });
  });

  it.each([[A, B], [B, A]])('are used for the same page under another address: %s then %s', async (first, second) => {
    pages[A] = redirect(B);
    const fetcher = make();
    await fetcher.fetchPage(first);
    const readAt = clock;
    clock += HOUR;
    expect(await fetcher.fetchPage(second)).toMatchObject({
      status: 'ok', html: 'page B', finalUrl: B, fetchedAt: new Date(readAt).toISOString(), fromCache: true,
    });
    const before = asked();
    expect(before.filter((u) => u === B)).toHaveLength(1);
    // Neither address is asked for again until the page itself is 6 hours old.
    clock += HOUR;
    for (const url of [A, B]) expect(await make().fetchPage(url)).toMatchObject({ status: 'ok', html: 'page B' });
    expect(asked()).toEqual(before);
    clock = readAt + 6 * HOUR;
    await fetcher.fetchPage(second);
    expect(asked().filter((u) => u === B)).toHaveLength(2);
  });

  it('are used even while the shop is blocked', async () => {
    const fetcher = make();
    await fetcher.fetchPage(A);
    pages[B] = html('', 403);
    await fetcher.fetchPage(B);
    expect(await fetcher.fetchPage(A)).toMatchObject({ status: 'ok', fromCache: true });
  });

  it('are shared by calls made at the same time, with only one called new', async () => {
    const fetcher = make();
    const both = await Promise.all([fetcher.fetchPage(A), fetcher.fetchPage(`${A}#x`)]);
    expect(both.map((p) => p.status === 'ok' && p.fromCache)).toEqual([false, true]);
    expect(calls).toHaveLength(2);
  });

  it('are deleted once out of date', async () => {
    const folder = join(dir, 'fetcher', 'pages', 'scan');
    const fetcher = make();
    await fetcher.fetchPage(A);
    const [old] = await readdir(folder);
    await writeFile(join(folder, 'mine.txt'), 'not ours to delete');
    clock += 6 * HOUR;
    await fetcher.fetchPage(B);
    const left = await readdir(folder);
    expect(left).toHaveLength(2);
    expect(left).toContain('mine.txt');
    expect(left).not.toContain(old);
  });

  it('do not last for ever when the clock was once wrong', async () => {
    clock = START + 1000 * HOUR;
    await make().fetchPage(A);
    clock = START;
    expect(await make().fetchPage(A)).toMatchObject({ fromCache: false });
  });
});

describe('blocks', () => {
  it.each<[string, Reply]>([
    ['403', html('no', 403)],
    ['429', html('no', 429)],
    ['a CAPTCHA page with status 200', html('<title>Just a moment...</title><script>window._cf_chl_opt={}</script>')],
    ['a CAPTCHA page with status 503', html('<title>Just a moment...</title><script>window._cf_chl_opt={}</script>', 503)],
    ['a challenge header', reply(null, 202, { 'x-amzn-waf-action': 'challenge' })],
  ])('the whole shop for 24 hours after %s, across restarts', async (_name, refusal) => {
    pages[A] = refusal;
    const fetcher = make();
    const result = await fetcher.fetchPage(A);
    const until = new Date(clock + 24 * HOUR).toISOString();
    expect(result).toEqual({ status: 'blocked', until });
    clock += 24 * HOUR - 1;
    for (const f of [fetcher, make()]) {
      expect(await f.fetchPage(B)).toEqual({ status: 'blocked', until });
      expect(await f.blockedUntil('scan')).toBe(until);
      expect(await f.blockedUntil('overclockers')).toBeNull();
    }
    expect(calls).toHaveLength(2);
    clock += 1;
    expect(await fetcher.blockedUntil('scan')).toBeNull();
    expect(await fetcher.fetchPage(B)).toMatchObject({ status: 'ok' });
    expect(asked().slice(2)).toEqual([`${SCAN}/robots.txt`, B]);
  });

  it.each([
    ['172800', 48 * HOUR],
    ['60', 24 * HOUR],
    [new Date(START + 72 * HOUR).toUTCString(), 72 * HOUR],
    ['9'.repeat(40), 365 * 24 * HOUR],
    ['rubbish', 24 * HOUR],
  ])('respect Retry-After: %s', async (value, wait) => {
    pages[`${SCAN}/robots.txt`] = reply('', 429, { 'retry-after': value });
    await make().fetchPage(A);
    const until = Date.parse((await make().blockedUntil('scan'))!);
    expect(Math.abs(until - START - wait)).toBeLessThanOrEqual(SEC);
  });

  it('stop requests that were already waiting', async () => {
    pages[A] = html('', 429);
    const fetcher = make();
    const results = await Promise.all([A, B, `${SCAN}/c`].map((u) => fetcher.fetchPage(u)));
    expect(results.map((r) => r.status)).toEqual(['blocked', 'blocked', 'blocked']);
    expect(asked()).toEqual([`${SCAN}/robots.txt`, A]);
  });

  it('are not caused by a page that only mentions reCAPTCHA', async () => {
    pages[A] = html(
      '<title>An SSD</title><script type="application/ld+json">{"@type":"Product"}</script>' +
        '<div class="recaptcha-info small">The site is protected by reCAPTCHA</div>',
    );
    expect(await make().fetchPage(A)).toMatchObject({ status: 'ok' });
  });
});

describe('failures', () => {
  it.each<[string, Reply, number]>([
    ['not_found', html('gone', 404), 15 * MIN],
    ['not_found', html('gone', 410), 15 * MIN],
    ['server_error', html('oops', 500), 15 * MIN],
    ['server_error', html('busy', 503, { 'retry-after': '3600' }), HOUR],
    ['not_html', reply('{}', 200, { 'content-type': 'application/json' }), 15 * MIN],
    ['not_html', reply(new Uint8Array(3)), 15 * MIN],
    ['too_large', html('x'.repeat(MAX_PAGE_BYTES + 1)), 15 * MIN],
    ['network_error', () => Promise.reject(new TypeError('reset')), 15 * MIN],
  ])('%s: the page is left alone for a while, across restarts', async (reason, answer, wait) => {
    pages[A] = answer;
    const first = await make().fetchPage(A);
    expect(first).toEqual(failed(reason));
    clock += wait - 1;
    expect(await make().fetchPage(A)).toEqual(first);
    expect(calls).toHaveLength(2);
    clock += 1;
    await make().fetchPage(A);
    expect(calls).toHaveLength(3);
  });

  it('accepts a page of exactly the maximum size', async () => {
    pages[A] = html('x'.repeat(MAX_PAGE_BYTES));
    expect(await make().fetchPage(A)).toMatchObject({ status: 'ok' });
  });

  it('times out while waiting for an answer, or part-way through the page', async () => {
    let cancelled = false;
    pages[A] = () => new Promise(() => {});
    pages[B] = html(new ReadableStream({ start: (c) => c.enqueue(new Uint8Array(5)), cancel: () => void (cancelled = true) }));
    const fetcher = make({ timeoutMs: 40 });
    expect(await fetcher.fetchPage(A)).toEqual(failed('timeout'));
    expect(await fetcher.fetchPage(B)).toEqual(failed('timeout'));
    expect(calls.at(-1)!.init.signal!.aborted).toBe(true);
    expect(cancelled).toBe(false); // only real fetch ties the body to the signal; covered below
  });
});

describe('text', () => {
  it.each<[string, string, Uint8Array]>([
    ['the header', 'text/html; charset=ISO-8859-1', Buffer.from('£5', 'latin1')],
    ['the page', 'text/html', Buffer.from('<meta charset="windows-1252">£5', 'latin1')],
    ['UTF-8 by default', 'text/html', Buffer.from('£5')],
    ['a guess when it is not UTF-8', 'text/html; charset=nonsense', Buffer.from('£5', 'latin1')],
    ['a byte order mark over the header', 'text/html; charset=iso-8859-1', Buffer.from('\uFEFF£5')],
  ])('is decoded using %s', async (_name, type, body) => {
    pages[A] = reply(body as BodyInit, 200, { 'content-type': type });
    const page = await make().fetchPage(A);
    expect(page.status === 'ok' && page.html.endsWith('£5') && !page.html.includes('Â')).toBe(true);
  });
});

describe('damaged or unwritable state', () => {
  it.each(['{"half":', '{}', '[]', '{"version":1,"lastRequest":null,"blockedUntil":"soon","robots":{},"failures":{},"pages":{}}'])(
    'makes no request and leaves the file alone: %s',
    async (text) => {
      await mkdir(join(dir, 'fetcher'), { recursive: true });
      await writeFile(stateFile(), text);
      const fetcher = make();
      expect(await fetcher.fetchPage(A)).toEqual(failed('storage_error'));
      expect(await fetcher.blockedUntil('scan')).toBe('unknown');
      expect(calls).toEqual([]);
      expect(warnings.join()).toMatch(/damaged/);
      expect(await readFile(stateFile(), 'utf8')).toBe(text);
      await rm(stateFile());
      expect(await fetcher.fetchPage(A)).toMatchObject({ status: 'ok' });
    },
  );

  it('makes no request when it cannot save', async () => {
    await writeFile(join(dir, 'fetcher'), 'a file where the folder should be');
    expect(await make().fetchPage(A)).toEqual(failed('storage_error'));
    expect(calls).toEqual([]);
  });

  it('remembers a block it could not save, and saves it later', async () => {
    const blocker = `${stateFile()}.tmp`;
    pages[A] = async () => {
      await mkdir(blocker);
      return html('', 403)();
    };
    const fetcher = make();
    expect(await fetcher.fetchPage(A)).toMatchObject({ status: 'blocked' });
    expect(JSON.parse(await readFile(stateFile(), 'utf8')).blockedUntil).toBeNull();
    await rm(blocker, { recursive: true });
    expect(await fetcher.fetchPage(B)).toMatchObject({ status: 'blocked' });
    expect(await make().fetchPage(B)).toMatchObject({ status: 'blocked' });
    expect(calls).toHaveLength(2);
  });

  it('does not ask again for a page whose saved copy is damaged', async () => {
    await make().fetchPage(A);
    const folder = join(dir, 'fetcher', 'pages', 'scan');
    await writeFile(join(folder, (await readdir(folder))[0]!), '{');
    expect(await make().fetchPage(A)).toEqual(failed('storage_error'));
    expect(calls).toHaveLength(2);
  });
});

it('works with the real fetch: unpacking, limits, cookies and cut-off downloads (a server on this laptop only)', async () => {
  const seen: { url: string; cookie: string | undefined; agent: string | undefined }[] = [];
  let closed = false;
  const server = createServer((req, res) => {
    seen.push({ url: req.url!, cookie: req.headers.cookie, agent: req.headers['user-agent'] });
    const type = req.url === '/robots.txt' ? 'text/plain' : 'text/html; charset=utf-8';
    res.setHeader('content-type', type).setHeader('set-cookie', 'id=1');
    if (req.url === '/robots.txt') return void res.end('User-agent: *\nAllow: /');
    if (req.url === '/moved') return void res.writeHead(302, { location: '/zipped' }).end();
    if (req.url === '/slow') return void (res.on('close', () => (closed = true)), res.write('part'));
    res.setHeader('content-encoding', 'gzip');
    res.end(gzipSync(req.url === '/zipped' ? 'only £5' : 'x'.repeat(MAX_PAGE_BYTES + 1)));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const local = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const fetcher = make({ fetch: ((url: string, init: RequestInit) => fetch(url.replace(SCAN, local), init)) as typeof fetch, timeoutMs: 1500 });
    expect(await fetcher.fetchPage(`${SCAN}/moved`)).toMatchObject({ status: 'ok', html: 'only £5', finalUrl: `${SCAN}/zipped` });
    expect(await fetcher.fetchPage(`${SCAN}/bomb`)).toEqual(failed('too_large'));
    expect(await fetcher.fetchPage(`${SCAN}/slow`)).toEqual(failed('timeout'));
    await expect.poll(() => closed).toBe(true);
    expect(seen.every((s) => s.cookie === undefined && s.agent === USER_AGENT)).toBe(true);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
