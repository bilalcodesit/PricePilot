import { createClient } from '@supabase/supabase-js';
import { SESSION_KEY, createAuth, isEmailedLink } from './auth';
import { readConfig } from './config';
import { createSupabaseRemote } from './remote';
import { createSyncedStore } from './syncedStore';
import type { Cloud, CloudOptions } from './types';

const REQUEST_TIMEOUT_MS = 15_000;

/** No settings, or unusable ones: everything stays on this device. */
function withoutAccounts({ local }: CloudOptions): Cloud {
  const off = async () => ({ ok: false as const, message: "Accounts aren't set up yet." });
  const state = { status: 'unavailable' } as const;
  const sync = { status: 'idle' } as const;
  return {
    store: local,
    account: {
      getState: () => state,
      getSync: () => sync,
      subscribe: () => () => {},
      signIn: off,
      signUp: off,
      signOut: off,
      requestPasswordReset: off,
      updatePassword: off,
      deleteAccount: off,
      refresh: async () => {},
    },
  };
}

/** `internal.fetch` lets tests stand in for the network. */
export function createCloud(options: CloudOptions, internal: { fetch?: typeof fetch } = {}): Cloud {
  const config = readConfig(options.url, options.anonKey);
  if (!config) return withoutAccounts(options);

  const send: typeof fetch = internal.fetch ?? ((...args) => fetch(...args));
  const openedFromLink =
    options.handlesEmailLinks && typeof window !== 'undefined' && isEmailedLink(window.location.href);

  const client = createClient(config.url, config.key, {
    auth: {
      flowType: 'pkce',
      storage: options.sessionStorage,
      storageKey: SESSION_KEY,
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: options.handlesEmailLinks,
    },
    // Say there's a problem promptly. The next focus or click tries again.
    db: { retry: false },
    global: {
      // Without a limit, one request that never answers would hold up every later save.
      fetch: (input, init) => send(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS) }),
    },
  });

  /** Check the session. If it had to be renewed, load again what was refused before. */
  const checkSession = async () => {
    if (await auth.recheck()) await synced.refresh();
  };

  const synced = createSyncedStore({
    local: options.local,
    remoteFor: (userId) => createSupabaseRemote(client, userId),
    onSignedOut: () => void checkSession(),
  });
  const auth = createAuth({
    client,
    sessionStorage: options.sessionStorage,
    accountPageUrl: options.accountPageUrl,
    openedFromLink,
    setUser: synced.setUser,
    cleaned: synced.cleaned,
  });

  const { recheck: _recheck, getLinkProblem, clearLinkProblem, ...account } = auth;
  return {
    store: synced.store,
    account: {
      ...account,
      getSync: () => getLinkProblem() ?? synced.getSync(),
      subscribe(listener) {
        const stops = [auth.subscribe(listener), synced.onSyncChange(listener)];
        return () => stops.forEach((stop) => stop());
      },
      async refresh() {
        clearLinkProblem();
        if (auth.getState().status === 'signed_out') await auth.recheck();
        // Ask about the session as well: after the account is deleted elsewhere, the
        // database keeps answering for up to an hour, with empty lists.
        else void checkSession();
        await synced.refresh();
      },
    },
  };
}
