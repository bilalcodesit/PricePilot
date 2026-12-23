// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMemoryStore } from '@pricepilot/shared';
import { createCloud } from './createCloud';
import { authError, createTestServer, createTestStorage, json, session } from './testServer';

let server: ReturnType<typeof createTestServer>;
beforeEach(() => {
  server = createTestServer();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

/** Open a page that receives emailed links, with whatever this browser already holds. */
function open(address: string, storage = createTestStorage()) {
  window.history.replaceState(null, '', address);
  const { account } = createCloud(
    {
      url: 'https://test.supabase.co',
      anonKey: 'sb_publishable_test',
      local: createMemoryStore(),
      sessionStorage: storage.storage,
      accountPageUrl: 'https://site.test/account',
      handlesEmailLinks: true,
    },
    { fetch: server.fetch },
  );
  const seen: unknown[] = [];
  account.subscribe(() => seen.push(account.getState()));
  return { account, storage, seen };
}
const settled = (account: ReturnType<typeof open>['account']) =>
  vi.waitFor(() => expect(account.getState().status).not.toBe('loading'), { timeout: 3000 });
const withSession = () => createTestStorage({ 'pricepilot-auth': JSON.stringify(session()) });

it('a reset link asks for a new password, and never looks like an ordinary sign-in first', async () => {
  server.on('POST /auth/v1/recover', json({}));
  const first = open('/account');
  await settled(first.account);
  await first.account.requestPasswordReset('ann@example.test');

  server.on('POST /auth/v1/token', json(session()));
  const { account, seen } = open('/account?reset=1&code=abc', first.storage);
  await settled(account);
  await new Promise((r) => setTimeout(r, 30));
  expect(account.getState()).toMatchObject({ status: 'signed_in', recovering: true });
  expect(seen.filter((s) => (s as { recovering?: boolean }).recovering === false)).toEqual([]);
  expect(server.to('/auth/v1/token')[0]!.query.grant_type).toBe('pkce');
  expect(window.location.search).toBe('?reset=1');
  expect(account.getSync().status).not.toBe('error');
});

it('choosing the new password in one tab stops the tab that asked for the link from asking too', async () => {
  server.on('POST /auth/v1/recover', json({}));
  const first = open('/account');
  await settled(first.account);
  await first.account.requestPasswordReset('ann@example.test');
  server.on('POST /auth/v1/token', json(session()));
  const second = open('/account?reset=1&code=abc', first.storage);
  await settled(second.account);
  await vi.waitFor(() => expect(first.account.getState()).toMatchObject({ recovering: true }));

  server.on('PUT /auth/v1/user', json(session().user));
  expect(await second.account.updatePassword('correct horse battery')).toEqual({ ok: true });
  expect(second.account.getState()).toMatchObject({ status: 'signed_in', recovering: false });
  await vi.waitFor(() => expect(first.account.getState()).toMatchObject({ status: 'signed_in', recovering: false }));
});

it('a confirmation link signs in', async () => {
  server.on('POST /auth/v1/signup', json(session().user));
  const first = open('/account');
  await settled(first.account);
  await first.account.signUp('ann@example.test', 'correct horse battery');
  server.on('POST /auth/v1/token', json(session()));
  const { account } = open('/account?code=abc', first.storage);
  await settled(account);
  expect(account.getState()).toMatchObject({ status: 'signed_in', recovering: false });
  await vi.waitFor(() => expect(account.getSync()).toEqual({ status: 'idle' }));
});

it('a link opened in a different browser ends signed out, not stuck', async () => {
  const { account } = open('/account?code=abc');
  await settled(account);
  expect(account.getState()).toEqual({ status: 'signed_out' });
  expect(server.to('/auth/v1/token')).toEqual([]);
});

it.each(['/account?code=abc', '/account?error=access_denied&error_code=otp_expired', '/account#error=access_denied'])(
  'explains a failed link to someone already signed in: %s',
  async (address) => {
    const { account } = open(address, withSession());
    await settled(account);
    await vi.waitFor(() => expect(account.getSync().status).toBe('error'));
    expect(account.getState().status).toBe('signed_in');
    expect(account.getSync()).toMatchObject({ message: expect.stringMatching(/emailed link didn't work/) });
    expect(account.getSync()).toBe(account.getSync());
    await account.refresh();
    expect(account.getSync().status).toBe('idle');
  },
);

it('a link the account rejects ends signed out', async () => {
  server.on('POST /auth/v1/recover', json({}));
  const first = open('/account');
  await settled(first.account);
  await first.account.requestPasswordReset('ann@example.test');
  server.on('POST /auth/v1/token', authError(400, 'flow_state_expired'));
  const { account } = open('/account?reset=1&code=old', first.storage);
  await settled(account);
  expect(account.getState()).toEqual({ status: 'signed_out' });
});
