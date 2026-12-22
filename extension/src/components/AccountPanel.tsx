import { useState, type ReactNode } from 'react';
import { Button, Card, Notice, SignInForm, Spinner, useAccount } from '@pricepilot/ui';
import { DASHBOARD_ACCOUNT_URL } from '../services/dashboard';
import { SyncError } from './SyncError';

const DashboardLink = ({ children }: { children: ReactNode }) => (
  <a
    href={DASHBOARD_ACCOUNT_URL}
    target="_blank"
    rel="noopener noreferrer"
    className="font-semibold text-ink-strong underline underline-offset-2"
  >
    {children}
  </a>
);

/** Side panel link to the account. Nothing when accounts aren't set up. */
export function AccountLink({ onOpen }: { onOpen: () => void }) {
  const { state } = useAccount();
  if (state.status === 'unavailable' || state.status === 'loading') return null;
  return (
    <button type="button" onClick={onOpen} className="text-xs font-semibold text-white underline underline-offset-2">
      {state.status === 'signed_in' ? 'Account' : 'Sign in'}
    </button>
  );
}

/** Sign in or out. Creating an account and new passwords happen on the dashboard. */
export function AccountPanel() {
  const { account, state } = useAccount();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (state.status === 'unavailable') return null;
  if (state.status === 'loading') {
    return (
      <div className="flex justify-center py-10">
        <Spinner />
      </div>
    );
  }

  if (state.status === 'signed_out') {
    return (
      <Card className="p-4">
        <h2 className="text-base font-bold text-ink-strong">Sign in</h2>
        <p className="mt-1 text-sm">
          Optional. It keeps your watchlist the same here and on the PricePilot dashboard. Anything you've saved here is
          added to your account.
        </p>
        <SignInForm className="mt-4">
          <p className="pt-1 text-sm">
            <DashboardLink>Create an account or reset your password</DashboardLink> on the dashboard.
          </p>
        </SignInForm>
      </Card>
    );
  }

  if (state.recovering) {
    return (
      <Card className="p-4">
        <h2 className="text-base font-bold text-ink-strong">Choose a new password</h2>
        <p className="mt-1 text-sm">
          <DashboardLink>Finish on the dashboard</DashboardLink>, then come back here.
        </p>
      </Card>
    );
  }

  async function signOut() {
    setBusy(true);
    setError(null);
    const r = await account.signOut();
    setBusy(false);
    if (!r.ok) setError(r.message);
  }

  return (
    <>
      <Card className="p-4">
        <h2 className="text-base font-bold text-ink-strong">Your account</h2>
        <p className="mt-1 break-words text-sm">
          Signed in as <span className="font-semibold text-ink-strong">{state.user.email}</span>
        </p>
        <p className="mt-2 text-sm">Your watchlist is the same here and on the dashboard.</p>
        {error && <Notice tone="danger" className="mt-3">{error}</Notice>}
        <Button variant="secondary" size="sm" className="mt-4" disabled={busy} onClick={() => void signOut()}>
          {busy ? 'Signing out…' : 'Sign out'}
        </Button>
        <p className="mt-2 text-xs text-ink-muted">
          Signing out clears your saved products from this browser. They stay in your account.
        </p>
      </Card>
      <SyncError />
    </>
  );
}
