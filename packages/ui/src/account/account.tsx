import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from 'react';
import type { AccountApi, AccountState, SyncState } from '@pricepilot/cloud';

const AccountContext = createContext<AccountApi | null>(null);

/** Makes the account available to every screen, and refreshes it when the window regains focus. */
export function AccountProvider({ account, children }: { account: AccountApi; children: ReactNode }) {
  useEffect(() => {
    const onFocus = () => void account.refresh();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [account]);
  return <AccountContext.Provider value={account}>{children}</AccountContext.Provider>;
}

export function useAccount(): { account: AccountApi; state: AccountState; sync: SyncState } {
  const account = useContext(AccountContext);
  if (!account) throw new Error('useAccount must be used inside <AccountProvider>');
  return {
    account,
    state: useSyncExternalStore(account.subscribe, account.getState),
    sync: useSyncExternalStore(account.subscribe, account.getSync),
  };
}
