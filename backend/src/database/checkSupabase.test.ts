import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/** Runs scripts/check-supabase.mjs against a pretend Supabase on this computer. */

// Each test starts a new process, which can be slow on a busy computer.
vi.setConfig({ testTimeout: 60_000 });

const SCRIPT = fileURLToPath(new URL('../../../scripts/check-supabase.mjs', import.meta.url));
const PRIVATE = ['watchlist_items', 'comparison_history', 'notification_preferences', 'profiles'];
const jwt = (role: string) => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ role })).toString('base64url')}.sig`;
const KEY = 'sb_publishable_abc123';

type Reply = [status: number, body: unknown];
const REFUSED: Reply = [401, { code: '42501', message: 'permission denied' }];

/** Replies that differ from a correctly set up project, by "METHOD /path". */
let overrides: Record<string, Reply> = {};
let requests: string[] = [];
let server: Server;
let dir: string;
let url: string;

function healthy(method: string, path: string): Reply {
  if (path === '/auth/v1/settings') return [200, { external: { email: true }, disable_signup: false, mailer_autoconfirm: false }];
  if (method === 'GET' && !PRIVATE.some((t) => path.endsWith(t))) return [200, []];
  return REFUSED;
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'pricepilot-check-'));
  server = createServer((req, res) => {
    const id = `${req.method} ${req.url!.split('?')[0]}`;
    requests.push(id);
    const [status, body] =
      req.headers.apikey === KEY || req.headers.apikey === jwt('anon')
        ? (overrides[id] ?? healthy(req.method!, req.url!.split('?')[0]!))
        : [401, { message: 'Invalid API key' }];
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  overrides = {};
  requests = [];
});

function run(env: string | null): Promise<{ code: number; out: string }> {
  const path = join(dir, '.env');
  rmSync(path, { force: true });
  if (env !== null) writeFileSync(path, env);
  return new Promise((done) =>
    execFile(process.execPath, [SCRIPT, path], (error, stdout, stderr) =>
      done({ code: error ? Number(error.code) : 0, out: stdout + stderr }),
    ),
  );
}
const envWith = (key: string, address = url) => `VITE_SUPABASE_URL=${address}\nVITE_SUPABASE_ANON_KEY=${key}\n`;

describe('check-supabase', () => {
  it.each([['new-style key', KEY], ['older key', jwt('anon')]])('passes a good project (%s), never printing the key', async (_, key) => {
    const { code, out } = await run(`\uFEFF${envWith(key)}`);
    expect(out).not.toContain('FAIL');
    expect(out).toContain('All good');
    expect(out).not.toContain(key);
    expect(code).toBe(0);
    // Settings, then a read and a write for each of the 8 tables, then deletion.
    expect(requests).toHaveLength(18);
  });

  it.each([['new-style', 'sb_secret_topsecret'], ['older', jwt('service_role')]])('refuses a secret key (%s) without sending it', async (_, key) => {
    const { code, out } = await run(envWith(key));
    expect(out).toContain('SECRET key');
    expect(out).not.toContain(key);
    expect(code).toBe(1);
    expect(requests).toEqual([]);
  });

  it.each([
    ['no .env', () => null, 'There is no .env file'],
    ['empty settings', () => envWith('', ''), 'VITE_SUPABASE_URL is empty'],
    ['no key', () => envWith(''), 'VITE_SUPABASE_ANON_KEY is empty'],
    ['a key that is not a key', () => envWith('hello'), 'not a Supabase public key'],
    ['a dashboard address', () => envWith(KEY, 'https://supabase.com/dashboard/project/abc'), 'not the Project URL'],
    ['an address with extra parts', () => envWith(KEY, 'https://abc.supabase.co/rest/v1/'), 'not the Project URL'],
    ['an insecure address', () => envWith(KEY, 'http://abc.supabase.co'), 'must start with https'],
    ['a key from another project', () => envWith('sb_publishable_other'), 'did not accept the public key'],
    // Port 1 is never listening.
    ['an unreachable project', () => envWith(KEY, 'http://127.0.0.1:1'), 'could not be reached'],
  ])('explains %s', async (_, env, message) => {
    const { code, out } = await run(env());
    expect(out).toContain(message);
    expect(out).toContain('What to do:');
    expect(code).toBe(1);
  });

  it.each<[string, string, Reply, string]>([
    ['a missing table', 'GET /rest/v1/watchlist_items', [404, { code: 'PGRST205' }], 'watchlist_items: the table does not exist'],
    ['a readable private table', 'GET /rest/v1/profiles', [200, []], 'profiles: a signed-out visitor is allowed to read it'],
    ['a writable catalogue', 'POST /rest/v1/products', [400, { code: '23502' }], 'products: a signed-out visitor is allowed to write to it'],
    ['an unreadable catalogue', 'GET /rest/v1/products', REFUSED, 'products: visitors cannot read the catalogue'],
    ['a server error', 'POST /rest/v1/products', [500, null], 'products: writing could not be checked'],
    ['no deletion function', 'POST /rest/v1/rpc/delete_my_account', [404, { code: 'PGRST202' }], 'deletion function does not exist'],
    ['a paused project', 'GET /auth/v1/settings', [540, null], 'not as expected (code 540)'],
    ['email confirmation off', 'GET /auth/v1/settings', [200, { external: { email: true }, mailer_autoconfirm: true }], 'not asked to confirm'],
    ['sign-ups off', 'GET /auth/v1/settings', [200, { external: { email: true }, disable_signup: true, mailer_autoconfirm: false }], 'are switched off'],
  ])('reports %s', async (_, request, reply, message) => {
    overrides = { [request]: reply };
    const { code, out } = await run(envWith(KEY));
    expect(out).toContain(`FAIL  `);
    expect(out).toContain(message);
    expect(out).toContain('1 problem found');
    expect(code).toBe(1);
  });
});
