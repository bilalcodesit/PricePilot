import type { KeyValueStore } from '@pricepilot/shared';

export interface AccountUser {
  id: string;
  email: string;
}

export type AccountState =
  /** No Supabase settings in .env: everything stays on this device. */
  | { status: 'unavailable' }
  /** Working out whether someone is signed in. */
  | { status: 'loading' }
  | { status: 'signed_out' }
  /** `recovering`: arrived from a password-reset email and must choose a new password. */
  | { status: 'signed_in'; user: AccountUser; recovering: boolean };

export type SyncState = { status: 'idle' } | { status: 'syncing' } | { status: 'error'; message: string };

/** `message` is always plain English, ready to show. */
export type AccountResult = { ok: true } | { ok: false; message: string };
export type SignUpResult = { ok: true; needsEmailConfirmation: boolean } | { ok: false; message: string };

/** Methods never throw: failures come back as `{ ok: false, message }`. */
export interface AccountApi {
  getState(): AccountState;
  getSync(): SyncState;
  /** Called after any change to either state. Returns an unsubscribe function. */
  subscribe(listener: () => void): () => void;

  signIn(email: string, password: string): Promise<AccountResult>;
  signUp(email: string, password: string): Promise<SignUpResult>;
  signOut(): Promise<AccountResult>;
  /** Always succeeds for a well-formed address, so it can't reveal who has an account. */
  requestPasswordReset(email: string): Promise<AccountResult>;
  updatePassword(password: string): Promise<AccountResult>;
  /** Permanently deletes the account and everything stored in it. */
  deleteAccount(): Promise<AccountResult>;
  /** Fetch the latest from the account now (e.g. when the window regains focus). */
  refresh(): Promise<void>;
}

/** Storage for the sign-in session. Matches what supabase-js expects. */
export interface SessionStorage {
  getItem(key: string): Promise<string | null> | string | null;
  setItem(key: string, value: string): Promise<void> | void;
  removeItem(key: string): Promise<void> | void;
}

export interface CloudOptions {
  /** From VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY. Missing or malformed → 'unavailable'. */
  url: string | undefined;
  anonKey: string | undefined;
  /** This device's storage, used when signed out and as the offline copy. */
  local: KeyValueStore;
  sessionStorage: SessionStorage;
  /**
   * The web page that emailed links (confirm, reset) return to. Without one,
   * creating an account and resetting a password are refused. PricePilot has had
   * no such page since its website was removed.
   */
  accountPageUrl?: string;
  /** True on that page. False in the extension, which can't receive emailed links. */
  handlesEmailLinks: boolean;
}

export interface Cloud {
  account: AccountApi;
  /**
   * Drop-in KeyValueStore for the app. Signed out: this device. Signed in: the
   * account, for SYNCED_KEYS; other keys always stay on this device.
   */
  store: KeyValueStore;
}

export const MIN_PASSWORD_LENGTH = 10;
