import type { AccountApi, AccountState, SyncState } from './types';

/**
 * In-memory account for UI tests. Password "wrong-password" is always refused.
 * `calls` records method names and arguments.
 */
export function createFakeAccount(initial: AccountState = { status: 'signed_out' }): AccountApi & {
  calls: unknown[][];
  set(state: AccountState): void;
  setSync(sync: SyncState): void;
} {
  let state = initial;
  let sync: SyncState = { status: 'idle' };
  const listeners = new Set<() => void>();
  const calls: unknown[][] = [];
  const emit = () => listeners.forEach((l) => l());
  const set = (s: AccountState) => {
    state = s;
    emit();
  };
  return {
    calls,
    set,
    setSync(s) {
      sync = s;
      emit();
    },
    getState: () => state,
    getSync: () => sync,
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    async signIn(email, password) {
      calls.push(['signIn', email, password]);
      if (password === 'wrong-password') return { ok: false, message: 'That email and password don\'t match.' };
      set({ status: 'signed_in', user: { id: 'user-1', email }, recovering: false });
      return { ok: true };
    },
    async signUp(email, password) {
      calls.push(['signUp', email, password]);
      return { ok: true, needsEmailConfirmation: true };
    },
    async signOut() {
      calls.push(['signOut']);
      set({ status: 'signed_out' });
      return { ok: true };
    },
    async requestPasswordReset(email) {
      calls.push(['requestPasswordReset', email]);
      return { ok: true };
    },
    async updatePassword(password) {
      calls.push(['updatePassword', password]);
      if (state.status === 'signed_in') set({ ...state, recovering: false });
      return { ok: true };
    },
    async deleteAccount() {
      calls.push(['deleteAccount']);
      set({ status: 'signed_out' });
      return { ok: true };
    },
    async refresh() {
      calls.push(['refresh']);
    },
  };
}
