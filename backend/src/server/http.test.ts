import { request, type IncomingHttpHeaders } from 'node:http';
import { connect } from 'node:net';
import { networkInterfaces } from 'node:os';
import { createLiveClient, LiveError, type LiveProductView } from '@pricepilot/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrackingService } from '../scraping/contract';
import { createHttpServer, describeError, type HttpServer } from './http';

const EXTENSION = `chrome-extension://${'a'.repeat(32)}`;
const SHOP_URL = 'https://www.scan.co.uk/products/an-ssd';

const view = (id = 'p1'): LiveProductView => ({
  id,
  name: null,
  brand: null,
  addedAt: '2026-12-22T12:00:00.000Z',
  target: null,
  listings: [
    {
      id: 'l1',
      retailer: 'scan',
      url: SHOP_URL,
      addedAt: '2026-12-22T12:00:00.000Z',
      latest: null,
      problem: null,
      match: 'reference',
      stale: false,
      checking: true,
    },
  ],
  ranked: [],
  beforeDelivery: false,
  history: [],
});

const fakeService = () => ({
  status: vi.fn<TrackingService['status']>(async () => ({ ok: true, dailyChecks: true, shops: [{ retailer: 'argos', blockedUntil: null }] })),
  list: vi.fn<TrackingService['list']>(async () => [view()]),
  get: vi.fn<TrackingService['get']>(async (id) => view(id)),
  add: vi.fn<TrackingService['add']>(async () => view()),
  addListing: vi.fn<TrackingService['addListing']>(async (id) => view(id)),
  refresh: vi.fn<TrackingService['refresh']>(async (id) => view(id)),
  refreshAll: vi.fn<TrackingService['refreshAll']>(async () => [view()]),
  setTarget: vi.fn<TrackingService['setTarget']>(async (id) => view(id)),
  setDailyChecks: vi.fn<TrackingService['setDailyChecks']>(async (on) => ({ ok: true, dailyChecks: on, shops: [] })),
  checkDue: vi.fn<TrackingService['checkDue']>(async () => {}),
  remove: vi.fn<TrackingService['remove']>(async () => {}),
  removeListing: vi.fn<TrackingService['removeListing']>(async () => null),
});

let service: ReturnType<typeof fakeService>;
let server: HttpServer;
let port: number;
let logged: string[];

async function start(requestTimeoutMs?: number) {
  server = createHttpServer({
    service,
    allowedOrigins: [EXTENSION],
    port: 0,
    requestTimeoutMs,
    logError: (l) => logged.push(l),
  });
  ({ port } = await server.start());
}
beforeEach(async () => {
  service = fakeService();
  logged = [];
  await start();
});
afterEach(() => server.stop());

interface Sent {
  method?: string;
  path?: string;
  /** Undefined removes a header that is normally sent. */
  headers?: Record<string, string | undefined>;
  body?: string | Buffer;
}
interface Got {
  status: number;
  headers: IncomingHttpHeaders;
  text: string;
  error?: { code: string; message: string };
}
/** node:http, because a browser or fetch() won't let us send hostile headers. */
function send({ method = 'GET', path = '/api/products', headers = {}, body }: Sent = {}): Promise<Got> {
  const all: Record<string, string | undefined> = { Origin: EXTENSION, 'X-PricePilot': '1', ...headers };
  if (body !== undefined && !('Content-Type' in headers)) all['Content-Type'] = 'application/json';
  const given = Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined)) as Record<string, string>;
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, method, path, headers: given, agent: false }, (res) => {
      let text = '';
      res.setEncoding('utf8').on('data', (d: string) => (text += d));
      res.on('end', () => {
        const isJson = text.startsWith('{');
        resolve({
          status: res.statusCode!,
          headers: res.headers,
          text,
          error: isJson ? (JSON.parse(text) as { error?: Got['error'] }).error : undefined,
        });
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}
const untouched = () => Object.values(service).every((f) => f.mock.calls.length === 0);

describe('who may use it', () => {
  it('answers the extension', async () => {
    const r = await send();
    expect(r.status).toBe(200);
    expect(r.headers['access-control-allow-origin']).toBe(EXTENSION);
    expect(r.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it.each([
    ['missing', undefined],
    ['null', 'null'],
    ['another website', 'https://evil.example'],
    ['a longer name that starts the same', `${EXTENSION}.evil.example`],
    ['a page on this computer', 'http://localhost:5173'],
    ['different capitals', EXTENSION.toUpperCase()],
    ['another extension', `chrome-extension://${'b'.repeat(32)}`],
    ['empty', ''],
  ])('refuses an Origin that is %s, and says nothing about who is allowed', async (_n, origin) => {
    for (const method of ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS']) {
      const r = await send({ method, headers: { Origin: origin }, ...(method === 'POST' || method === 'PUT' ? { body: '{}' } : {}) });
      expect(r.status).toBe(403);
      expect(r.headers['access-control-allow-origin']).toBeUndefined();
      expect(r.headers['access-control-allow-methods']).toBeUndefined();
      expect(r.headers.vary).toBe('Origin');
    }
    expect(untouched()).toBe(true);
  });

  it('refuses a website that points its own name at this laptop', async () => {
    for (const host of ['evil.example', `evil.example:${port}`, '127.0.0.1', `127.0.0.1:${port + 1}`, `localhost.:${port}`]) {
      const r = await send({ headers: { Host: host } });
      expect(r.status, host).toBe(403);
      expect(r.headers['access-control-allow-origin']).toBeUndefined();
    }
    expect(untouched()).toBe(true);
    expect((await send({ headers: { Host: `localhost:${port}` } })).status).toBe(200);
  });

  it('refuses an old-style request with no Host at all', async () => {
    const reply = await raw(`GET /api/products HTTP/1.0\r\nOrigin: ${EXTENSION}\r\nX-PricePilot: 1\r\n\r\n`);
    expect(reply).toMatch(/^HTTP\/1\.1 403/);
    expect(untouched()).toBe(true);
  });

  it('refuses a request without our header, or with the wrong value', async () => {
    expect((await send({ headers: { 'X-PricePilot': undefined } })).status).toBe(403);
    expect((await send({ headers: { 'X-PricePilot': '2' } })).status).toBe(403);
    expect(untouched()).toBe(true);
  });

  it("can't be reached at the laptop's network address", async () => {
    const lan = Object.values(networkInterfaces()).flat().find((n) => n && n.family === 'IPv4' && !n.internal);
    if (!lan) return;
    await expect(
      new Promise((resolve, reject) => {
        const s = connect({ host: lan.address, port, timeout: 1500 }, () => (s.destroy(), resolve('connected')));
        s.on('error', reject).on('timeout', () => (s.destroy(), reject(new Error('no answer'))));
      }),
    ).rejects.toThrow();
  });
});

describe('preflight', () => {
  const ask = { 'X-PricePilot': undefined, 'Access-Control-Request-Method': 'POST' };
  it('allows only what the apps need, briefly', async () => {
    const r = await send({ method: 'OPTIONS', headers: ask });
    expect(r.status).toBe(204);
    expect(r.headers).toMatchObject({
      'access-control-allow-origin': EXTENSION,
      'access-control-allow-methods': 'GET, POST, PUT, DELETE',
      'access-control-allow-headers': 'Content-Type, X-PricePilot',
      'access-control-max-age': '600',
      vary: 'Origin',
    });
    expect(r.headers['access-control-allow-private-network']).toBeUndefined();
    expect(untouched()).toBe(true);
  });
  it('allows a private network request only when asked, and only from an allowed origin', async () => {
    const pna = { ...ask, 'Access-Control-Request-Private-Network': 'true' };
    const good = await send({ method: 'OPTIONS', headers: pna });
    expect(good.headers['access-control-allow-private-network']).toBe('true');
    const bad = await send({ method: 'OPTIONS', headers: { ...pna, Origin: 'https://evil.example' } });
    expect(bad.headers['access-control-allow-private-network']).toBeUndefined();
  });
});

describe('what may be sent', () => {
  const post = (body: string | Buffer, headers: Sent['headers'] = {}, path = '/api/products') =>
    send({ method: 'POST', path, body, headers });

  it.each(['text/plain', 'application/x-www-form-urlencoded', 'application/json, text/plain', 'application/jsonp', undefined])(
    'refuses a body sent as %s',
    async (type) => {
      const r = await post(JSON.stringify({ url: SHOP_URL }), { 'Content-Type': type });
      expect([r.status, r.error?.code]).toEqual([415, 'invalid_request']);
      expect(untouched()).toBe(true);
    },
  );

  it.each([
    ['nothing', ''],
    ['half of some JSON', '{"url":'],
    ['a list', '[]'],
    ['null', 'null'],
    ['text', '"https://www.scan.co.uk"'],
    ['no url', '{}'],
    ['an extra field', JSON.stringify({ url: SHOP_URL, retailer: 'scan' })],
    ['__proto__', `{"url":"${SHOP_URL}","__proto__":{}}`],
    ['only an inherited name', '{"toString":"x"}'],
    ['a url that is not text', '{"url":["https://www.scan.co.uk"]}'],
    ['a blank url', '{"url":"  "}'],
    ['a url that is too long', JSON.stringify({ url: `https://www.scan.co.uk/${'a'.repeat(2048)}` })],
    ['broken text encoding', Buffer.from([0x7b, 0x22, 0xff, 0x22, 0x3a, 0x31, 0x7d])],
  ])('refuses %s', async (_n, body) => {
    for (const path of ['/api/products', '/api/products/p1/listings']) {
      const r = await post(body, {}, path);
      expect([r.status, r.error?.code]).toEqual([400, 'invalid_request']);
    }
    expect(untouched()).toBe(true);
  });

  it('refuses anything but {} on a refresh', async () => {
    for (const path of ['/api/refresh', '/api/products/p1/refresh']) {
      for (const body of ['', '[]', '{"all":true}']) expect((await post(body, {}, path)).status).toBe(400);
    }
    expect(untouched()).toBe(true);
  });

  it.each([
    ['/api/products/p1/target', ['', '[]', '{}', '{"amount":"9999"}', '{"amount":99.5}', '{"amount":true}', '{"amount":1e30}', '{"amount":9999,"setAt":"now"}']],
    ['/api/settings', ['', 'null', '{}', '{"dailyChecks":null}', '{"dailyChecks":"false"}', '{"dailyChecks":0}', '{"dailyChecks":true,"gapMs":0}']],
  ])('refuses anything unexpected sent to %s', async (path, bodies) => {
    for (const body of bodies) {
      const r = await send({ method: 'PUT', path, body });
      expect([r.status, r.error?.code], body).toEqual([400, 'invalid_request']);
    }
    const plain = await send({ method: 'PUT', path, body: '{}', headers: { 'Content-Type': 'text/plain' } });
    expect(plain.status).toBe(415);
    expect((await send({ method: 'PUT', path, body: 'a'.repeat(9000) })).status).toBe(413);
    expect((await send({ method: 'PUT', path, body: '{}', headers: { 'X-PricePilot': undefined } })).status).toBe(403);
    expect(untouched()).toBe(true);
  });

  it('refuses a body that is too big, whether or not its size is declared', async () => {
    const big = JSON.stringify({ url: 'a'.repeat(9000) });
    expect((await post(big)).status).toBe(413);
    const chunked = await raw(
      `POST /api/products HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: ${EXTENSION}\r\nX-PricePilot: 1\r\n` +
        `Content-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n2400\r\n${'a'.repeat(0x2400)}\r\n`,
    );
    expect(chunked).toMatch(/^HTTP\/1\.1 413/);
    expect(untouched()).toBe(true);
  });

  it('gives up on a body that arrives too slowly', async () => {
    await server.stop();
    await start(200);
    const reply = await raw(
      `POST /api/products HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: ${EXTENSION}\r\nX-PricePilot: 1\r\n` +
        'Content-Type: application/json\r\nContent-Length: 50\r\n\r\n{"url"',
    );
    expect(reply).not.toMatch(/^HTTP\/1\.1 2/);
    expect(untouched()).toBe(true);
    expect(logged).toEqual([]);
    expect((await send()).status).toBe(200);
  });

  it('refuses oversized headers', async () => {
    expect((await send({ headers: { 'X-Extra': 'a'.repeat(9000) } })).status).toBe(431);
  });
});

describe('addresses', () => {
  it.each([
    '/',
    '/api',
    '/api/products/',
    '/api/products?x=1',
    '/API/products',
    '/api/products/..',
    '/api/products/../refresh',
    '/api/products/%2e%2e',
    '/api/products/..%2f..%2fdata',
    '/api/products/..\\data',
    '/api/products/p1%00',
    '/api/products/a.json',
    `/api/products/${'a'.repeat(65)}`,
    '/api/products/p1/listings/..%2f..',
    '//evil.example/api/products',
    'http://evil.example/api/products',
  ])('has nothing at %s', async (path) => {
    for (const method of ['GET', 'DELETE', 'POST']) {
      const r = await send({ method, path, ...(method === 'POST' ? { body: '{}' } : {}) });
      expect([r.status, r.error?.code]).toEqual([404, 'not_found']);
    }
    expect(untouched()).toBe(true);
  });

  it.each([
    ['PUT', '/api/products', 'GET, POST'],
    ['DELETE', '/api/products', 'GET, POST'],
    ['GET', '/api/refresh', 'POST'],
    ['POST', '/api/settings', 'PUT'],
    ['DELETE', '/api/products/p1/target', 'PUT'],
    ['POST', '/api/status', 'GET'],
    ['PATCH', '/api/products/p1', 'GET, DELETE'],
    ['GET', '/api/products/p1/listings/l1', 'DELETE'],
  ])('refuses %s %s', async (method, path, allow) => {
    const r = await send({ method, path });
    expect([r.status, r.error?.code, r.headers.allow]).toEqual([405, 'invalid_request', allow]);
    expect(untouched()).toBe(true);
  });
});

describe('answers', () => {
  it('carries safe headers on every answer, good or bad', async () => {
    for (const sent of [{}, { path: '/nope' }, { headers: { Origin: 'https://evil.example' } }]) {
      expect((await send(sent)).headers).toMatchObject({
        'content-type': 'application/json; charset=utf-8',
        'x-content-type-options': 'nosniff',
        'cache-control': 'no-store',
        'content-security-policy': expect.stringContaining("default-src 'none'"),
        vary: 'Origin',
      });
    }
  });

  it.each([
    ['invalid_request', 400],
    ['unsupported_url', 400],
    ['already_added', 409],
    ['limit_reached', 409],
    ['not_found', 404],
    ['forbidden', 403],
    ['server_error', 500],
  ] as const)('passes on %s as %i', async (code, status) => {
    service.get.mockRejectedValue(new LiveError(code, 'Plain words.'));
    const r = await send({ path: '/api/products/p1' });
    expect([r.status, r.error]).toEqual([status, { code, message: 'Plain words.' }]);
    expect(logged).toEqual([]);
  });

  it('keeps the details of anything unexpected to its own window', async () => {
    service.list.mockRejectedValue(new Error('secret at https://www.scan.co.uk/p?token=abc <html>page</html>'));
    const r = await send();
    expect(r.status).toBe(500);
    expect(r.error?.code).toBe('server_error');
    expect(r.text).not.toMatch(/secret|scan|token/);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain('secret at https://www.scan.co.uk/p');
    expect(logged[0]).not.toMatch(/token|html/);
  });

  it("doesn't log text quoted by a JSON error", () => {
    let error: unknown;
    try {
      JSON.parse('customer details');
    } catch (e) {
      error = e;
    }
    expect(describeError(error)).not.toContain('customer');
  });
});

it('works with the real client, for every method', async () => {
  const client = createLiveClient({
    baseUrl: `http://127.0.0.1:${port}`,
    fetch: (input, init) => fetch(input, { ...init, headers: { ...(init?.headers as object), Origin: EXTENSION } }),
  });
  expect((await client.status()).shops).toHaveLength(1);
  expect(await client.listProducts()).toEqual([view()]);
  expect(await client.getProduct('p2')).toEqual(view('p2'));
  await client.addProduct(SHOP_URL);
  expect(service.add).toHaveBeenCalledWith(SHOP_URL);
  await client.addListing('p2', SHOP_URL);
  expect(service.addListing).toHaveBeenCalledWith('p2', SHOP_URL);
  await client.refreshProduct('p2');
  expect(service.refresh).toHaveBeenCalledWith('p2');
  expect(await client.refreshAll()).toEqual([view()]);
  expect(await client.setTarget('p2', 9999)).toEqual(view('p2'));
  await client.setTarget('p2', null);
  expect(service.setTarget.mock.calls).toEqual([['p2', 9999], ['p2', null]]);
  expect(await client.setDailyChecks(false)).toMatchObject({ dailyChecks: false });
  expect(service.setDailyChecks).toHaveBeenCalledExactlyOnceWith(false);
  await client.removeProduct('p2');
  expect(service.remove).toHaveBeenCalledWith('p2');
  expect(await client.removeListing('p2', 'l1')).toBeNull();
  expect(service.removeListing).toHaveBeenCalledWith('p2', 'l1');
  service.removeListing.mockResolvedValue(view('p2'));
  expect(await client.removeListing('p2', 'l2')).toEqual(view('p2'));
  service.add.mockRejectedValue(new LiveError('already_added', 'You already have that one.'));
  await expect(client.addProduct(SHOP_URL)).rejects.toMatchObject({ code: 'already_added', message: 'You already have that one.' });
});

/** Send exact bytes and return whatever comes back before the server hangs up. */
function raw(text: string): Promise<string> {
  return new Promise((resolve) => {
    let got = '';
    const s = connect(port, '127.0.0.1', () => s.write(text));
    s.on('data', (d) => (got += d.toString()));
    s.on('error', () => {});
    s.on('close', () => resolve(got));
  });
}
