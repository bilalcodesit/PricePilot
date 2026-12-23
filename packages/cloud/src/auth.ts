import type { AuthError, Session, SupabaseClient } from '@supabase/supabase-js';
import { MESSAGES, tokenFor, toRemoteError, RemoteError } from './remote';
import {
  MIN_PASSWORD_LENGTH,
  type AccountApi,
  type AccountResult,
  type AccountState,
  type SessionStorage,
  type SyncState,
} from './types';

export const SESSION_KEY = 'pricepilot-auth';
/** Holds the user id while they owe us a new password, so reloading the page doesn't skip it. */
const RECOVERING_KEY = 'pricepilot-recovering';

/** Signing out on this device doesn't wait longer than this for the account to hear about it. */
const SIGN_OUT_WAIT_MS = 3_000;
/** A session renewed this recently and still refused won't be helped by renewing it again. */
const RENEW_AGAIN_AFTER_MS = 60_000;
/** The password is stored with bcrypt, which can't use more than this. */
const MAX_PASSWORD_BYTES = 72;

const TOO_MANY = 'Too many tries. Wait a few minutes, then try again.';
const FAILED = 'Something went wrong. Try again in a minute.';
const LINK_FAILED =
  "That emailed link didn't work. It may have expired, been used already, or been opened in a different browser from the one that asked for it. You're still signed in.";

export type AuthApi = Omit<AccountApi, 'getSync' | 'refresh'> & {
  /**
   * Find out whether the session still works, and sign out if it doesn't.
   * True if it had to be renewed, so whatever was refused is worth trying again.
   */
  recheck(): Promise<boolean>;
  /** A failed emailed link, when someone was already signed in. */
  getLinkProblem(): SyncState | null;
  clearLinkProblem(): void;
};

export interface AuthOptions {
  client: SupabaseClient;
  sessionStorage: SessionStorage;
  accountPageUrl?: string;
  /** The page was opened from an emailed link that still has to be checked. */
  openedFromLink: boolean;
  /** Point the synced store at this person, before any screen hears about the change. */
  setUser(userId: string | null): void;
  /** Resolves when the last person's data has gone from this device. */
  cleaned(): Promise<void>;
}

const isUnreachable = (e: AuthError) => e.name === 'AuthRetryableFetchError';
/**
 * The account itself saying this session is over. Anything else, such as a web
 * filter answering in its place, says nothing about the session, so it must
 * never sign anyone out.
 */
const isOver = (e: AuthError) =>
  e.name === 'AuthSessionMissingError' ||
  ['session_not_found', 'session_expired', 'user_not_found', 'user_banned', 'refresh_token_not_found', 'refresh_token_already_used'].includes(
    e.code ?? '',
  );
const isEmail = (s: string) => s.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

export function authMessage(error: AuthError): string {
  // Status 0 is no connection; anything else here means the service is struggling.
  if (isUnreachable(error)) return error.status ? MESSAGES.busy : MESSAGES.unreachable;
  switch (error.code) {
    case 'invalid_credentials':
      return "That email and password don't match.";
    case 'email_not_confirmed':
      return 'Confirm your email address first, using the link we emailed you.';
    case 'user_banned':
      return "This account can't be used.";
    case 'signup_disabled':
    case 'email_provider_disabled':
      return "New accounts aren't being accepted at the moment.";
    case 'email_address_invalid':
    case 'validation_failed':
      return "That email address doesn't look right.";
    case 'weak_password':
      return 'That password is too easy to guess. Try a longer or less common one.';
    case 'same_password':
      return "That's already your password. Choose a different one.";
    case 'reauthentication_needed':
      return 'To change your password, sign out, sign in again and then try again.';
    case 'over_request_rate_limit':
    case 'over_email_send_rate_limit':
      return TOO_MANY;
  }
  if (error.name === 'AuthSessionMissingError') return MESSAGES.signedOut;
  if (error.status === 429) return TOO_MANY;
  return FAILED;
}

function passwordProblem(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (new TextEncoder().encode(password).length > MAX_PASSWORD_BYTES) return 'That password is too long. Use a shorter one.';
  return null;
}

export function createAuth(options: AuthOptions): AuthApi {
  const { client, sessionStorage, setUser } = options;
  const { accountPageUrl } = options;

  let state: AccountState = { status: 'loading' };
  let linkProblem: SyncState | null = null;
  /** Someone who is signing out: late news about their session is ignored. */
  let leaving: string | null = null;
  const listeners = new Set<() => void>();

  function setState(next: AccountState) {
    if (JSON.stringify(next) === JSON.stringify(state)) return; // keep the same object for React
    state = next;
    setUser(next.status === 'signed_in' ? next.user.id : null);
    listeners.forEach((l) => l());
  }

  const isRecovering = async (userId: string) => {
    try {
      return (await sessionStorage.getItem(RECOVERING_KEY)) === userId;
    } catch {
      return false;
    }
  };
  async function setRecovering(userId: string | null) {
    try {
      if (userId) await sessionStorage.setItem(RECOVERING_KEY, userId);
      else await sessionStorage.removeItem(RECOVERING_KEY);
    } catch {
      // Storage blocked: it just won't survive a reload.
    }
  }

  function signedIn(session: Session, recovering: boolean) {
    if (!session.user?.id || session.user.id === leaving) return;
    setState({ status: 'signed_in', user: { id: session.user.id, email: session.user.email ?? '' }, recovering });
  }

  function signedOut() {
    void setRecovering(null);
    setState({ status: 'signed_out' });
  }

  const recoveringNow = (userId: string) =>
    state.status === 'signed_in' && state.user.id === userId && state.recovering;

  /** The saved session, read without the network. */
  async function storedSession(): Promise<Session | null> {
    try {
      const s = JSON.parse((await sessionStorage.getItem(SESSION_KEY)) ?? 'null') as Session | null;
      return s?.refresh_token && s.user?.id ? s : null;
    } catch {
      return null;
    }
  }

  /** Whether the emailed link signed them in. */
  async function checkLink(): Promise<boolean> {
    const { error } = await client.auth.initialize();
    // The library announces a password reset just after this. Let that arrive
    // first, or the page would briefly show an ordinary signed-in account.
    await new Promise((resolve) => setTimeout(resolve, 0));
    // It takes the code out of the address once it has used it.
    return !error && !isEmailedLink(window.location.href);
  }
  const linkCheck = options.openedFromLink ? checkLink().catch(() => false) : null;

  // Nothing in this callback waits for, or is waited on by, another auth call:
  // doing that here can lock the library up. It only records what happened.
  client.auth.onAuthStateChange((event, session) => {
    if (event === 'INITIAL_SESSION') return void start(session);
    if (event === 'SIGNED_OUT') return signedOut();
    if (!session) return;
    if (event === 'PASSWORD_RECOVERY') {
      void setRecovering(session.user.id);
      return signedIn(session, true);
    }
    // Only a new password sends this, perhaps from another tab: it's no longer owed.
    if (event === 'USER_UPDATED') return signedIn(session, false);
    // While starting up, `start` decides, because it knows about unfinished password resets.
    if (state.status === 'loading') return;
    signedIn(session, recoveringNow(session.user.id));
  });

  // Offline with an old session, the library spends up to 30 seconds retrying
  // before it says anything. Show the saved copy meanwhile.
  if (!options.openedFromLink) {
    void storedSession().then(async (s) => {
      if (!s) return;
      const recovering = await isRecovering(s.user.id);
      if (state.status === 'loading') signedIn(s, recovering);
    });
  }

  async function start(session: Session | null) {
    // No session can also mean "couldn't reach the account to renew it". Then
    // the saved one is still there, and they stay signed in. If it was refused,
    // the library has already deleted it.
    const linkWorked = await linkCheck;
    const s = session ?? (await storedSession());
    if (!s) return signedOut();
    const recovering = recoveringNow(s.user.id) || (await isRecovering(s.user.id));
    signedIn(s, recovering);
    if (options.openedFromLink && !linkWorked) {
      linkProblem = { status: 'error', message: LINK_FAILED };
      listeners.forEach((l) => l());
    }
  }

  /** Turns anything unexpected into a message, because these methods never throw. */
  async function attempt<T>(work: () => Promise<T>): Promise<T | { ok: false; message: string }> {
    try {
      return await work();
    } catch (e) {
      return { ok: false, message: e instanceof RemoteError ? e.message : FAILED };
    }
  }
  const failed = (error: AuthError) => ({ ok: false as const, message: authMessage(error) });

  /** Sign out here whatever the connection is doing. */
  function leave(): Promise<void> {
    leavingWork ??= doLeave().finally(() => (leavingWork = null));
    return leavingWork;
  }
  let leavingWork: Promise<void> | null = null;
  /**
   * The library's own sign-out, which can go on long after we stopped waiting.
   * It ends whichever session is stored when it gets there, so nobody may sign
   * in until it has finished. The same goes for a check on the last session.
   */
  let libraryLeaving: Promise<unknown> = Promise.resolve();
  async function finishLeaving() {
    await rechecking;
    await leavingWork;
    await libraryLeaving;
  }

  async function doLeave() {
    const userId = state.status === 'signed_in' ? state.user.id : null;
    leaving = userId;
    linkProblem = null;
    try {
      signedOut();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const waited = new Promise<void>((resolve) => (timer = setTimeout(resolve, SIGN_OUT_WAIT_MS)));
      // 'local' is this device only: other devices stay signed in.
      libraryLeaving = client.auth.signOut({ scope: 'local' }).catch(() => {});
      await Promise.race([libraryLeaving, waited]);
      clearTimeout(timer);
      // The library may still be waiting for the network. Don't leave the session behind.
      if ((await storedSession())?.user.id === userId) await sessionStorage.removeItem(SESSION_KEY);
      await options.cleaned();
    } finally {
      leaving = null;
    }
  }

  let rechecking: Promise<boolean> | null = null;
  let renewedAt = -Infinity;
  async function doRecheck(): Promise<boolean> {
    if (leavingWork) return false;
    if (state.status === 'signed_out') {
      // Another window may have signed in without this one hearing about it.
      const s = await storedSession();
      if (s) signedIn(s, await isRecovering(s.user.id));
      return false;
    }
    if (state.status !== 'signed_in') return false;
    const { data, error } = await client.auth.getSession();
    if (!data.session) {
      if (!(error && isUnreachable(error)) && !(await storedSession())) signedOut();
      return false;
    }
    if (data.session.user.id !== state.user.id) {
      signedIn(data.session, false); // switched in another window
      return false;
    }
    // Asks the account itself, rather than trusting the saved session.
    const { error: refused } = await client.auth.getUser();
    if (!refused) return false;
    let over = isOver(refused);
    // Usually just out of date: a computer whose clock is slow doesn't know to renew it.
    if (refused.code === 'bad_jwt') {
      over = true;
      if (Date.now() - renewedAt > RENEW_AGAIN_AFTER_MS) {
        const { error: notRenewed } = await client.auth.refreshSession();
        // "Discarded" means another window renewed it first, which is just as good.
        if (!notRenewed || notRenewed.name === 'AuthRefreshDiscardedError') {
          renewedAt = Date.now();
          return true;
        }
        over = isOver(notRenewed);
      }
    }
    if (over) await leave();
    return false;
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getLinkProblem: () => linkProblem,
    clearLinkProblem() {
      if (!linkProblem) return;
      linkProblem = null;
      listeners.forEach((l) => l());
    },

    signIn: (email, password) =>
      attempt<AccountResult>(async () => {
        await finishLeaving(); // the last person first
        const { data, error } = await client.auth.signInWithPassword({ email: email.trim(), password });
        if (error) return failed(error);
        void setRecovering(null); // they know their password after all
        signedIn(data.session, false);
        return { ok: true };
      }),

    signUp: (email, password) =>
      attempt(async () => {
        if (!accountPageUrl) return { ok: false as const, message: MESSAGES.noAccountPage };
        const address = email.trim();
        if (!isEmail(address)) return { ok: false as const, message: "That email address doesn't look right." };
        const problem = passwordProblem(password);
        if (problem) return { ok: false as const, message: problem };
        await finishLeaving();
        const { data, error } = await client.auth.signUp({
          email: address,
          password,
          options: { emailRedirectTo: accountPageUrl },
        });
        // An address that's already registered looks exactly like a new one, so
        // nobody can use this form to find out who has an account.
        if (error?.code === 'user_already_exists' || error?.code === 'email_exists') {
          return { ok: true as const, needsEmailConfirmation: true };
        }
        if (error) return failed(error);
        if (data.session) signedIn(data.session, false);
        return { ok: true as const, needsEmailConfirmation: !data.session };
      }),

    signOut: () =>
      attempt<AccountResult>(async () => {
        await leave();
        return { ok: true };
      }),

    requestPasswordReset: (email) =>
      attempt<AccountResult>(async () => {
        if (!accountPageUrl) return { ok: false, message: MESSAGES.noAccountPage };
        const address = email.trim();
        if (!isEmail(address)) return { ok: false, message: "That email address doesn't look right." };
        await finishLeaving(); // or it would delete what the emailed link needs
        const { error } = await client.auth.resetPasswordForEmail(address, { redirectTo: `${accountPageUrl}?reset=1` });
        // Only "no connection" is reported. Every other failure, including "too
        // many emails", can happen only to addresses that have an account.
        if (error && isUnreachable(error) && !error.status) return failed(error);
        return { ok: true };
      }),

    updatePassword: (password) =>
      attempt<AccountResult>(async () => {
        const problem = passwordProblem(password);
        if (problem) return { ok: false, message: problem };
        const { data, error } = await client.auth.updateUser({ password });
        if (error) return failed(error);
        await setRecovering(null);
        if (state.status === 'signed_in' && state.user.id === data.user.id) setState({ ...state, recovering: false });
        return { ok: true };
      }),

    deleteAccount: () =>
      attempt<AccountResult>(async () => {
        if (state.status !== 'signed_in') return { ok: false, message: MESSAGES.signedOut };
        // Pinned to the person who asked, even if someone else signs in meanwhile.
        const token = await tokenFor(client, state.user.id);
        const response = await client.rpc('delete_my_account').setHeader('Authorization', `Bearer ${token}`);
        if (response.error) {
          const e = toRemoteError(response);
          return { ok: false, message: e.kind === 'refused' ? "Your account couldn't be deleted. Try again in a minute." : e.message };
        }
        await leave();
        return { ok: true };
      }),

    recheck() {
      rechecking ??= doRecheck()
        .catch(() => false)
        .finally(() => (rechecking = null));
      return rechecking;
    },
  };
}

/** Does this address look like it came from one of our emails? */
export function isEmailedLink(href: string): boolean {
  const url = new URL(href);
  const fragment = new URLSearchParams(url.hash.replace(/^#/, ''));
  return ['code', 'error', 'error_code', 'error_description'].some((k) => url.searchParams.has(k) || fragment.has(k));
}
