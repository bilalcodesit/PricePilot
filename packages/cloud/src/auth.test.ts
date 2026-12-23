import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryStore, normaliseWatchlist } from '@pricepilot/shared';
import { createCloud } from './createCloud';
import { MESSAGES } from './remote';
import { authError, createTestServer, json, session, startCloud } from './testServer';

const PASSWORD = 'correct horse battery';
const SIGN_IN = 'POST /auth/v1/token';
const row = (product_id: string) => ({ product_id, added_at: '2026-12-01T10:00:00+00:00', target_price: null, alert_active: false, last_notified_at: null, last_notified_price: null, detected: null });

let server: ReturnType<typeof createTestServer>;
beforeEach(() => {
  server = createTestServer();
  server.on('POST /auth/v1/logout', { status: 204 });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const until = (check: () => void) => vi.waitFor(check, { timeout: 3000 });
async function signedInCloud(options: Parameters<typeof startCloud>[1] = {}) {
  const cloud = startCloud(server, { saved: { 'pricepilot-auth': JSON.stringify(session()) }, ...options });
  await until(() => expect(cloud.account.getState().status).toBe('signed_in'));
  return cloud;
}
async function signedOutCloud(options: Parameters<typeof startCloud>[1] = {}) {
  const cloud = startCloud(server, options);
  await until(() => expect(cloud.account.getState().status).toBe('signed_out'));
  return cloud;
}

describe('without usable settings', () => {
  it('keeps everything on the device and never touches the network', async () => {
    const local = createMemoryStore();
    const cloud = createCloud({ url: undefined, anonKey: undefined, local, sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} }, accountPageUrl: 'https://site.test/account', handlesEmailLinks: true }, { fetch: server.fetch });
    expect(cloud.store).toBe(local);
    expect(cloud.account.getState()).toEqual({ status: 'unavailable' });
    expect(cloud.account.getState()).toBe(cloud.account.getState());
    expect(await cloud.account.signIn('a@b.co', PASSWORD)).toMatchObject({ ok: false });
    expect(server.requests).toEqual([]);
  });

  it('refuses to start with a secret key', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(startCloud(server, { anonKey: 'sb_secret_x' }).account.getState()).toEqual({ status: 'unavailable' });
  });
});

describe('signing in', () => {
  it("shows the account and its data, and keeps the state object steady", async () => {
    server.on(SIGN_IN, json(session()));
    server.on('GET /rest/v1/watchlist_items', json([row('hers')]));
    const { account, store } = await signedOutCloud();
    expect(await account.signIn(' ann@example.test ', PASSWORD)).toEqual({ ok: true });
    const state = account.getState();
    expect(state).toEqual({ status: 'signed_in', user: { id: 'ann', email: 'ann@example.test' }, recovering: false });
    expect(account.getState()).toBe(state);
    expect(normaliseWatchlist(await store.get('watchlist')).map((i) => i.productId)).toEqual(['hers']);
    const [request] = server.to('/auth/v1/token');
    expect(request!.query.grant_type).toBe('password');
    expect(request!.body).toMatchObject({ email: 'ann@example.test', password: PASSWORD });
  });

  it.each([
    [authError(400, 'invalid_credentials'), "That email and password don't match."],
    [authError(400, 'email_not_confirmed'), 'Confirm your email address first, using the link we emailed you.'],
    [authError(429, 'over_request_rate_limit'), 'Too many tries. Wait a few minutes, then try again.'],
    [json({ msg: 'raw' }, 500), MESSAGES.busy],
    ['offline' as const, MESSAGES.unreachable],
    [authError(418, 'something_new'), 'Something went wrong. Try again in a minute.'],
  ])('explains failure %#', async (reply, message) => {
    server.on(SIGN_IN, reply);
    const { account } = await signedOutCloud();
    expect(await account.signIn('ann@example.test', PASSWORD)).toEqual({ ok: false, message });
    expect(account.getState()).toEqual({ status: 'signed_out' });
  });
});

describe('creating an account', () => {
  it('asks for email confirmation and sends people back to the account page', async () => {
    server.on('POST /auth/v1/signup', json(session().user));
    const { account } = await signedOutCloud();
    expect(await account.signUp('ann@example.test', PASSWORD)).toEqual({ ok: true, needsEmailConfirmation: true });
    const [request] = server.to('/auth/v1/signup');
    expect(request!.query.redirect_to).toBe('https://site.test/account');
    expect(request!.body).toMatchObject({ code_challenge: expect.any(String), code_challenge_method: 's256' });
  });

  it.each([json({ ...session().user, identities: [] }), authError(422, 'user_already_exists')])(
    'looks the same for an address that already has an account',
    async (reply) => {
      server.on('POST /auth/v1/signup', reply);
      const { account } = await signedOutCloud();
      expect(await account.signUp('ann@example.test', PASSWORD)).toEqual({ ok: true, needsEmailConfirmation: true });
    },
  );

  it('is refused, along with password resets, when no page can receive the emailed link', async () => {
    const { account } = await signedOutCloud({ accountPageUrl: undefined });
    expect(await account.signUp('ann@example.test', PASSWORD)).toEqual({ ok: false, message: MESSAGES.noAccountPage });
    expect(await account.requestPasswordReset('ann@example.test')).toEqual({ ok: false, message: MESSAGES.noAccountPage });
    expect(server.to('/auth/v1/signup')).toEqual([]);
    expect(server.to('/auth/v1/recover')).toEqual([]);
  });

  it('signs in straight away when no confirmation is needed', async () => {
    server.on('POST /auth/v1/signup', json(session()));
    const { account } = await signedOutCloud();
    expect(await account.signUp('ann@example.test', PASSWORD)).toEqual({ ok: true, needsEmailConfirmation: false });
    expect(account.getState().status).toBe('signed_in');
  });

  it.each(['short', 'é'.repeat(37)])('refuses password %s before sending anything', async (password) => {
    const { account } = await signedOutCloud();
    expect(await account.signUp('ann@example.test', password)).toMatchObject({ ok: false });
    expect(server.to('/auth/v1/signup')).toEqual([]);
  });
});

describe('password reset', () => {
  it('sends people back to the reset page', async () => {
    server.on('POST /auth/v1/recover', json({}));
    const { account } = await signedOutCloud();
    expect(await account.requestPasswordReset('ann@example.test')).toEqual({ ok: true });
    expect(server.to('/auth/v1/recover')[0]!.query.redirect_to).toBe('https://site.test/account?reset=1');
  });

  it("doesn't let a failure show that an address has an account", async () => {
    const { account } = await signedOutCloud();
    for (const reply of [authError(429, 'over_email_send_rate_limit'), json({ msg: 'mail failed' }, 500)]) {
      server.on('POST /auth/v1/recover', reply);
      expect(await account.requestPasswordReset('ann@example.test')).toEqual({ ok: true });
    }
    server.on('POST /auth/v1/recover', 'offline');
    expect(await account.requestPasswordReset('ann@example.test')).toEqual({ ok: false, message: MESSAGES.unreachable });
    expect(await account.requestPasswordReset('nonsense')).toMatchObject({ ok: false });
  });

  it('keeps asking for a new password after a reload, until it is changed', async () => {
    const { account, saved } = await signedInCloud({
      saved: { 'pricepilot-auth': JSON.stringify(session()), 'pricepilot-recovering': 'ann' },
    });
    expect(account.getState()).toMatchObject({ recovering: true });
    server.on('PUT /auth/v1/user', authError(422, 'same_password'));
    expect(await account.updatePassword(PASSWORD)).toEqual({ ok: false, message: "That's already your password. Choose a different one." });
    expect(account.getState()).toMatchObject({ recovering: true });
    server.on('PUT /auth/v1/user', json(session().user));
    expect(await account.updatePassword(PASSWORD)).toEqual({ ok: true });
    expect(account.getState()).toMatchObject({ status: 'signed_in', recovering: false });
    expect(saved.has('pricepilot-recovering')).toBe(false);
  });
});

describe('signing out', () => {
  it('signs out this device only and removes the copies', async () => {
    server.on('GET /rest/v1/watchlist_items', json([row('hers')]));
    const { account, store, local, saved } = await signedInCloud();
    await store.get('watchlist');
    expect(await account.signOut()).toEqual({ ok: true });
    expect(account.getState()).toEqual({ status: 'signed_out' });
    expect(server.to('/auth/v1/logout')[0]!.query.scope).toBe('local');
    expect(saved.has('pricepilot-auth')).toBe(false);
    expect(await local.get('cloud:ann:watchlist')).toMatchObject({ value: null });
    expect(normaliseWatchlist(await store.get('watchlist'))).toEqual([]);
  });

  it('works offline', async () => {
    const { account, saved } = await signedInCloud();
    server.on('POST /auth/v1/logout', 'offline');
    expect(await account.signOut()).toEqual({ ok: true });
    expect(account.getState()).toEqual({ status: 'signed_out' });
    expect(saved.has('pricepilot-auth')).toBe(false);
  });

  it('works offline with an expired session, without a long wait', async () => {
    server.on(SIGN_IN, 'offline');
    const { account, saved } = await signedInCloud({
      saved: { 'pricepilot-auth': JSON.stringify(session('ann', { expiresIn: -60 })) },
    });
    const signingOut = account.signOut();
    expect(account.getState()).toEqual({ status: 'signed_out' }); // immediately
    expect(await signingOut).toEqual({ ok: true });
    expect(saved.has('pricepilot-auth')).toBe(false);
  }, 10_000);

  it('can sign in again straight after', async () => {
    const { account } = await signedInCloud();
    server.on(SIGN_IN, json(session()));
    const leaving = account.signOut();
    expect(await account.signIn('ann@example.test', PASSWORD)).toEqual({ ok: true });
    await leaving;
    expect(account.getState().status).toBe('signed_in');
  });
});

describe('signing out on a bad connection', () => {
  it('never signs out the next person', async () => {
    let online = false;
    server.on(SIGN_IN, (r) => (r.query.grant_type === 'password' ? json(session('bob')) : online ? json(session()) : 'offline'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { account, saved } = await signedInCloud({
      saved: { 'pricepilot-auth': JSON.stringify(session('ann', { expiresIn: -60 })) },
    });
    await account.signOut();
    online = true;
    expect(await account.signIn('bob@example.test', PASSWORD)).toEqual({ ok: true });
    await new Promise((r) => setTimeout(r, 8_000)); // longer than the library's unfinished sign-out
    expect(account.getState()).toMatchObject({ status: 'signed_in', user: { id: 'bob' } });
    expect(saved.get('pricepilot-auth')).toContain('refresh-bob');
    expect(server.to('/auth/v1/logout').map((r) => r.headers.get('authorization'))).not.toContain('Bearer token-bob');
  }, 45_000);
});

describe('signing out while other things are still going on', () => {
  it.each(['user_not_found', 'session_not_found'])('a late "%s" about the last person does not touch the next one', async (code) => {
    server.on(SIGN_IN, json(session('bob')));
    const { account, saved } = await signedInCloud();
    server.on('GET /auth/v1/user', async () => {
      await new Promise((r) => setTimeout(r, 600));
      return authError(403, code);
    });
    void account.refresh();
    await until(() => expect(server.to('/auth/v1/user')).toHaveLength(1));
    await account.signOut();
    expect(await account.signIn('bob@example.test', PASSWORD)).toEqual({ ok: true });
    await new Promise((r) => setTimeout(r, 1_000));
    expect(account.getState()).toMatchObject({ status: 'signed_in', user: { id: 'bob' } });
    expect(saved.get('pricepilot-auth')).toContain('refresh-bob');
  });

  it('a password reset waits, so the emailed link still works', async () => {
    let online = false;
    server.on(SIGN_IN, () => (online ? json(session()) : 'offline'));
    server.on('POST /auth/v1/recover', json({}));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { account, saved } = await signedInCloud({
      saved: { 'pricepilot-auth': JSON.stringify(session('ann', { expiresIn: -60 })) },
    });
    await account.signOut();
    online = true;
    expect(await account.requestPasswordReset('ann@example.test')).toEqual({ ok: true });
    await new Promise((r) => setTimeout(r, 8_000));
    expect(saved.has('pricepilot-auth-code-verifier')).toBe(true);
  }, 45_000);
});

describe('sessions that stop working', () => {
  it('a web filter answering instead of the account signs nobody out', async () => {
    const { account, saved } = await signedInCloud();
    server.on('GET /auth/v1/user', { status: 403, html: '<h1>Blocked by your network</h1>' });
    await account.refresh();
    await until(() => expect(server.to('/auth/v1/user')).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 100));
    expect(account.getState().status).toBe('signed_in');
    expect(saved.has('pricepilot-auth')).toBe(true);
  });

  it('stays signed in when another window renewed the session first', async () => {
    const { account, saved } = await signedInCloud();
    server.on('GET /auth/v1/user', authError(403, 'bad_jwt'));
    server.on(SIGN_IN, () => {
      saved.set('pricepilot-auth', JSON.stringify({ ...session(), access_token: 'token-theirs', refresh_token: 'refresh-theirs' }));
      return json(session());
    });
    await account.refresh();
    await until(() => expect(server.to('/auth/v1/token')).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 100));
    expect(account.getState().status).toBe('signed_in');
    expect(saved.get('pricepilot-auth')).toContain('refresh-theirs');
  });

  it('renews a session the account says is out of date, then loads again', async () => {
    const { account } = await signedInCloud();
    await account.refresh();
    let renewed = false;
    server.on(SIGN_IN, () => ((renewed = true), json({ ...session(), access_token: 'token-new' })));
    server.on('GET /auth/v1/user', (r) => (r.headers.get('authorization') === 'Bearer token-new' ? json(session().user) : authError(403, 'bad_jwt')));
    server.on('GET /rest/v1/watchlist_items', (r) => (r.headers.get('authorization') === 'Bearer token-new' ? json([row('hers')]) : json({ message: 'JWT expired' }, 401)));
    await account.refresh();
    await until(() => expect(renewed && account.getSync().status).toBe('idle'));
    expect(account.getState().status).toBe('signed_in');
  });

  it('signs out if an out-of-date session cannot be renewed', async () => {
    const { account } = await signedInCloud();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    server.on(SIGN_IN, authError(400, 'refresh_token_not_found'));
    server.on('GET /auth/v1/user', authError(403, 'bad_jwt'));
    await account.refresh();
    await until(() => expect(account.getState()).toEqual({ status: 'signed_out' }));
  });

  it('gives up on a session that is refused again straight after renewing', async () => {
    const { account } = await signedInCloud();
    server.on(SIGN_IN, json(session()));
    server.on('GET /auth/v1/user', authError(403, 'bad_jwt'));
    await account.refresh();
    await until(() => expect(server.to('/auth/v1/token')).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 100)); // let that check finish, or the next refresh would join it
    expect(account.getState().status).toBe('signed_in');
    await account.refresh();
    await until(() => expect(account.getState()).toEqual({ status: 'signed_out' }));
    expect(server.to('/auth/v1/token')).toHaveLength(1);
  });

  it('notices that the account was deleted elsewhere, though the database still answers', async () => {
    const { account } = await signedInCloud();
    server.on('GET /auth/v1/user', authError(403, 'user_not_found'));
    await account.refresh();
    await until(() => expect(account.getState()).toEqual({ status: 'signed_out' }));
  });

  it('an expired session the account refuses to renew ends signed out', async () => {
    server.on(SIGN_IN, authError(400, 'refresh_token_not_found'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { account } = startCloud(server, { saved: { 'pricepilot-auth': JSON.stringify(session('ann', { expiresIn: -60 })) } });
    await until(() => expect(account.getState()).toEqual({ status: 'signed_out' }));
  });

  it('an expired session with no connection stays signed in and shows the copy', async () => {
    server.on(SIGN_IN, 'offline');
    const local = createMemoryStore({
      'cloud:user': 'ann',
      'cloud:ann:watchlist': { rev: '1', value: [{ productId: 'hers', addedAt: '2026-12-01T10:00:00.000Z' }] },
    });
    const { account, store } = await signedInCloud({ local, saved: { 'pricepilot-auth': JSON.stringify(session('ann', { expiresIn: -60 })) } });
    expect(normaliseWatchlist(await store.get('watchlist')).map((i) => i.productId)).toEqual(['hers']);
    expect(account.getState().status).toBe('signed_in');
  });

  it('is still signed in after the library gives up trying to renew offline', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    server.on(SIGN_IN, 'offline');
    const { account, saved } = startCloud(server, { saved: { 'pricepilot-auth': JSON.stringify(session('ann', { expiresIn: -60 })) } });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.to('/auth/v1/token').length).toBeGreaterThan(3);
    expect(account.getState()).toMatchObject({ status: 'signed_in', user: { id: 'ann' } });
    expect(saved.has('pricepilot-auth')).toBe(true);
  });

  it('a session revoked elsewhere ends signed out', async () => {
    const { account } = await signedInCloud();
    await account.refresh();
    server.on('GET /rest/v1/watchlist_items', json({ code: 'PGRST301', message: 'JWT expired' }, 401));
    server.on('GET /auth/v1/user', authError(403, 'session_not_found'));
    await account.refresh();
    await until(() => expect(account.getState()).toEqual({ status: 'signed_out' }));
  });

  it('stays signed in when the account is merely struggling', async () => {
    const { account } = await signedInCloud();
    server.on('GET /rest/v1/watchlist_items', json({ message: 'down' }, 503));
    await account.refresh();
    expect(account.getState().status).toBe('signed_in');
    expect(account.getSync()).toEqual({ status: 'error', message: MESSAGES.busy });
    expect(account.getSync()).toBe(account.getSync());
  });

  it('notices a sign-in from another window when refreshed', async () => {
    const { account, saved } = await signedOutCloud();
    saved.set('pricepilot-auth', JSON.stringify(session()));
    await account.refresh();
    expect(account.getState()).toMatchObject({ status: 'signed_in', user: { id: 'ann' } });
  });
});

describe('deleting the account', () => {
  it('deletes, then signs out', async () => {
    const { account } = await signedInCloud();
    server.on('POST /rest/v1/rpc/delete_my_account', { status: 204 });
    expect(await account.deleteAccount()).toEqual({ ok: true });
    const [request] = server.to('/rest/v1/rpc/delete_my_account');
    expect(request!.headers.get('authorization')).toBe('Bearer token-ann');
    expect(account.getState()).toEqual({ status: 'signed_out' });
  });

  it('stays signed in if it fails', async () => {
    const { account } = await signedInCloud();
    server.on('POST /rest/v1/rpc/delete_my_account', 'offline');
    expect(await account.deleteAccount()).toEqual({ ok: false, message: MESSAGES.unreachable });
    expect(account.getState().status).toBe('signed_in');
  });
});
