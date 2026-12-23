import { createMemoryStore } from '@pricepilot/shared';
import { createCloud } from './createCloud';
import type { CloudOptions, SessionStorage } from './types';

export interface SentRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Headers;
  body: unknown;
}
type Reply = { status?: number; body?: unknown; /** Not JSON: a page from something in between. */ html?: string } | 'offline';

export const json = (body: unknown, status = 200): Reply => ({ status, body });
export const authError = (status: number, error_code: string): Reply => ({ status, body: { error_code, msg: `raw ${error_code}` } });

/** Stands in for the network under the real Supabase library, and records every request. */
export function createTestServer() {
  const requests: SentRequest[] = [];
  const replies = new Map<string, Reply | ((r: SentRequest) => Reply | Promise<Reply>)>();
  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const request: SentRequest = {
      method: init?.method ?? 'GET',
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    };
    requests.push(request);
    const found = replies.get(`${request.method} ${request.path}`);
    const reply = typeof found === 'function' ? await found(request) : (found ?? { status: 200, body: [] });
    if (reply === 'offline') throw new TypeError('Failed to fetch');
    const status = reply.status ?? 200;
    return new Response(status === 204 ? null : (reply.html ?? JSON.stringify(reply.body ?? null)), { status });
  }) as typeof fetch;
  return {
    fetch: fakeFetch,
    requests,
    /** e.g. on('POST /auth/v1/signup', json({...})) */
    on(route: string, reply: Reply | ((r: SentRequest) => Reply | Promise<Reply>)) {
      replies.set(route, reply);
    },
    to: (path: string, method?: string) => requests.filter((r) => r.path === path && (!method || r.method === method)),
  };
}

export const session = (id = 'ann', { expiresIn = 3600, email = `${id}@example.test` } = {}) => ({
  access_token: `token-${id}`,
  refresh_token: `refresh-${id}`,
  token_type: 'bearer',
  expires_in: expiresIn,
  expires_at: Math.floor(Date.now() / 1000) + expiresIn,
  user: { id, email, aud: 'authenticated', app_metadata: {}, user_metadata: {}, identities: [{ id }], created_at: '2026-12-01T00:00:00Z' },
});

export function createTestStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const storage: SessionStorage = {
    getItem: async (k) => data.get(k) ?? null,
    setItem: async (k, v) => void data.set(k, v),
    removeItem: async (k) => void data.delete(k),
  };
  return { data, storage };
}

export function startCloud(
  server: ReturnType<typeof createTestServer>,
  { saved, ...options }: Partial<CloudOptions> & { saved?: Record<string, string> } = {},
) {
  const { data, storage } = createTestStorage(saved);
  const local = options.local ?? createMemoryStore();
  const cloud = createCloud(
    {
      url: 'https://test.supabase.co',
      anonKey: 'sb_publishable_test',
      sessionStorage: storage,
      accountPageUrl: 'https://site.test/account',
      handlesEmailLinks: false,
      ...options,
      local,
    },
    { fetch: server.fetch },
  );
  return { ...cloud, local, saved: data };
}
