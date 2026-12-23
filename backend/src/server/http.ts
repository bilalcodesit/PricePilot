import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  LIVE_API_HEADER,
  LIVE_API_PORT,
  LIVE_ID_PATTERN,
  LiveError,
  MAX_LIVE_URL_LENGTH,
  type LiveErrorCode,
} from '@pricepilot/shared';
import type { TrackingService } from '../scraping/contract';

/** Only this laptop can reach this address. */
const HOST = '127.0.0.1';
const MAX_BODY_BYTES = 8 * 1024;

export interface HttpServerOptions {
  service: TrackingService;
  /** Exact origins, e.g. chrome-extension://abc…. Nothing else is answered. */
  allowedOrigins: readonly string[];
  /** 0 picks any free port. */
  port?: number;
  /** How long a request may take to arrive in full. */
  requestTimeoutMs?: number;
  logError?: (line: string) => void;
}
export interface HttpServer {
  /** Resolves with the address once it is listening. Rejects if the port is taken. */
  start(): Promise<{ port: number; url: string }>;
  stop(): Promise<void>;
}

const STATUS: Record<LiveErrorCode, number> = {
  invalid_request: 400,
  unsupported_url: 400,
  forbidden: 403,
  not_found: 404,
  already_added: 409,
  limit_reached: 409,
  server_error: 500,
  not_running: 500,
};

/** A refusal decided here, where the status says more than the code does. */
class Refusal extends LiveError {
  readonly status: number;
  constructor(status: number, code: LiveErrorCode, message: string) {
    super(code, message);
    this.status = status;
  }
}
const forbidden = () => new Refusal(403, 'forbidden', "This page isn't allowed to use PricePilot's local server.");
const badRequest = (message: string, status = 400) => new Refusal(status, 'invalid_request', message);

interface Reply {
  status: number;
  body?: unknown;
}
type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
interface Route {
  path: RegExp;
  methods: Partial<Record<Method, (ids: string[], body: unknown) => Promise<Reply>>>;
}

/** The body must hold exactly these fields: anything extra is a mistake or a probe. */
function exactFields(body: unknown, names: readonly string[]): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw badRequest('Send a JSON object.');
  const sent = Object.keys(body);
  if (sent.length !== names.length || !names.every((n) => Object.hasOwn(body, n))) {
    throw badRequest(names.length ? `Send only: ${names.join(', ')}.` : 'Send an empty JSON object.');
  }
  return body as Record<string, unknown>;
}
function urlFrom(body: unknown): string {
  const { url } = exactFields(body, ['url']);
  if (typeof url !== 'string' || !url.trim()) throw badRequest("Paste the address of the product's page.");
  if (url.length > MAX_LIVE_URL_LENGTH) throw badRequest('That address is too long.');
  return url.trim();
}

/** Pence, or null to clear it. The service decides which amounts make sense. */
function amountFrom(body: unknown): number | null {
  const { amount } = exactFields(body, ['amount']);
  if (amount !== null && !Number.isSafeInteger(amount)) throw badRequest('Send the target price in pence, or null to clear it.');
  return amount as number | null;
}
function dailyChecksFrom(body: unknown): boolean {
  const { dailyChecks } = exactFields(body, ['dailyChecks']);
  if (typeof dailyChecks !== 'boolean') throw badRequest('Send true or false.');
  return dailyChecks;
}

function routesFor(service: TrackingService): Route[] {
  return [
    { path: /^\/api\/status$/, methods: { GET: async () => ({ status: 200, body: await service.status() }) } },
    {
      path: /^\/api\/settings$/,
      methods: { PUT: async (_ids, body) => ({ status: 200, body: await service.setDailyChecks(dailyChecksFrom(body)) }) },
    },
    {
      path: /^\/api\/products$/,
      methods: {
        GET: async () => ({ status: 200, body: { products: await service.list() } }),
        POST: async (_ids, body) => ({ status: 201, body: await service.add(urlFrom(body)) }),
      },
    },
    {
      path: /^\/api\/refresh$/,
      methods: {
        POST: async (_ids, body) => {
          exactFields(body, []);
          return { status: 202, body: { products: await service.refreshAll() } };
        },
      },
    },
    {
      path: /^\/api\/products\/([^/]+)$/,
      methods: {
        GET: async ([id]) => ({ status: 200, body: await service.get(id!) }),
        DELETE: async ([id]) => {
          await service.remove(id!);
          return { status: 204 };
        },
      },
    },
    {
      path: /^\/api\/products\/([^/]+)\/listings$/,
      methods: {
        POST: async ([id], body) => ({ status: 201, body: await service.addListing(id!, urlFrom(body)) }),
      },
    },
    {
      path: /^\/api\/products\/([^/]+)\/refresh$/,
      methods: {
        POST: async ([id], body) => {
          exactFields(body, []);
          return { status: 202, body: await service.refresh(id!) };
        },
      },
    },
    {
      path: /^\/api\/products\/([^/]+)\/target$/,
      methods: {
        PUT: async ([id], body) => ({ status: 200, body: await service.setTarget(id!, amountFrom(body)) }),
      },
    },
    {
      path: /^\/api\/products\/([^/]+)\/listings\/([^/]+)$/,
      methods: {
        DELETE: async ([id, listingId]) => {
          const left = await service.removeListing(id!, listingId!);
          return left ? { status: 200, body: left } : { status: 204 };
        },
      },
    },
  ];
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  // Insisting on JSON also means a web page can't send this without asking permission first.
  if (!/^application\/json(\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type'] ?? '')) {
    throw badRequest('Send JSON.', 415);
  }
  const chunks: Buffer[] = [];
  let size = 0;
  await new Promise<void>((resolve, reject) => {
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        chunks.length = 0;
        reject(badRequest('That request is too big.', 413));
      } else chunks.push(chunk);
    });
    req.on('end', resolve);
    // The sender gave up, or was cut off for being too slow. Nobody is left to answer.
    req.on('error', () => reject(badRequest('The request was cut short.')));
  });
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw badRequest("That isn't valid JSON.");
  }
}

/**
 * What went wrong, for the owner's own window. Shop pages and full addresses
 * must not end up in it, so markup and everything after a "?" are cut.
 */
export function describeError(e: unknown): string {
  if (!(e instanceof Error)) return 'Unexpected problem (no details).';
  // JSON's own errors quote the text they were given, which could be a page.
  const message =
    e instanceof SyntaxError
      ? '(message left out)'
      : e.message
          .replace(/<[\s\S]*/, '…')
          .replace(/(https?:\/\/[^\s?#]*)[?#]\S*/gi, '$1')
          .replace(/\p{Cc}+/gu, ' ')
          .slice(0, 300);
  const where = (e.stack ?? '').split('\n').filter((l) => /^ {4}at .*:\d+:\d+\)?$/.test(l)).slice(0, 5);
  return [`${e.name}: ${message}`, ...where].join('\n');
}

/** The local server's API, documented in packages/shared/src/live.ts. */
export function createHttpServer(options: HttpServerOptions): HttpServer {
  const { service, port = LIVE_API_PORT, requestTimeoutMs = 10_000 } = options;
  const logError = options.logError ?? ((line: string) => console.error(line));
  const origins = new Set(options.allowedOrigins);
  const routes = routesFor(service);
  let hosts = new Set<string>();

  async function answer(req: IncomingMessage, res: ServerResponse): Promise<Reply> {
    // A website can point its own name at 127.0.0.1. The Host header still gives that name away.
    if (!hosts.has(req.headers.host ?? '')) throw forbidden();
    const { origin } = req.headers;
    if (!origin || !origins.has(origin)) throw forbidden();
    // Only now may the browser let the page see an answer, including a refusal below.
    res.setHeader('Access-Control-Allow-Origin', origin);

    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE');
      res.setHeader('Access-Control-Allow-Headers', `Content-Type, ${LIVE_API_HEADER.name}`);
      res.setHeader('Access-Control-Max-Age', '600');
      if (req.headers['access-control-request-private-network'] === 'true') {
        res.setHeader('Access-Control-Allow-Private-Network', 'true');
      }
      return { status: 204 };
    }
    if (req.headers[LIVE_API_HEADER.name.toLowerCase()] !== LIVE_API_HEADER.value) throw forbidden();

    // Matched as sent, never decoded or tidied, so "..", "%2f" and "?" simply don't match.
    for (const { path, methods } of routes) {
      const ids = path.exec(req.url ?? '')?.slice(1);
      if (!ids) continue;
      if (!ids.every((id) => LIVE_ID_PATTERN.test(id))) break;
      const handler = Object.hasOwn(methods, req.method ?? '') ? methods[req.method as Method] : undefined;
      if (!handler) {
        res.setHeader('Allow', Object.keys(methods).join(', '));
        throw badRequest("That isn't something PricePilot's local server can do.", 405);
      }
      return handler(ids, req.method === 'POST' || req.method === 'PUT' ? await readJson(req) : undefined);
    }
    throw new Refusal(404, 'not_found', "PricePilot's local server doesn't have that.");
  }

  const server = createServer(
    {
      maxHeaderSize: 8 * 1024,
      headersTimeout: Math.min(5_000, requestTimeoutMs),
      requestTimeout: requestTimeoutMs,
      connectionsCheckingInterval: Math.min(1_000, requestTimeoutMs),
      keepAliveTimeout: 5_000,
    },
    (req, res) => void handle(req, res),
  );
  server.maxConnections = 50;

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    res.setHeader('Vary', 'Origin');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Referrer-Policy', 'no-referrer');

    let reply: Reply;
    let text: string | undefined;
    try {
      reply = await answer(req, res);
      if (reply.body !== undefined) text = JSON.stringify(reply.body);
    } catch (e) {
      const known = e instanceof LiveError;
      if (!known) logError(describeError(e));
      const code = known ? e.code : 'server_error';
      const message = known
        ? e.message
        : "Something went wrong in PricePilot's local server. Its PowerShell window has the details.";
      reply = { status: e instanceof Refusal ? e.status : STATUS[code] };
      text = JSON.stringify({ error: { code, message } });
    }
    if (res.destroyed) return;
    // Refused before it had all arrived: don't wait around for the rest.
    if (!req.complete) {
      res.setHeader('Connection', 'close');
      req.resume();
    }
    if (text !== undefined) res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.writeHead(reply.status).end(text);
  }

  return {
    start: () =>
      new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, HOST, () => {
          server.off('error', reject);
          const actual = (server.address() as AddressInfo).port;
          hosts = new Set([`${HOST}:${actual}`, `localhost:${actual}`]);
          resolve({ port: actual, url: `http://${HOST}:${actual}` });
        });
      }),
    stop: () =>
      new Promise((resolve) => {
        // Let answers in progress finish, but not for long.
        const force = setTimeout(() => server.closeAllConnections(), 2_000);
        server.close(() => {
          clearTimeout(force);
          resolve();
        });
        server.closeIdleConnections();
      }),
  };
}
