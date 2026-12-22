import { useAccount } from '@pricepilot/ui';

/** A quiet line when the account can't be reached. Nothing the rest of the time. */
export function SyncError() {
  const { account, state, sync } = useAccount();
  if (state.status !== 'signed_in' || sync.status !== 'error') return null;
  return (
    <p role="status" className="px-1 text-xs text-ink-muted">
      {sync.message}{' '}
      <button
        type="button"
        onClick={() => void account.refresh()}
        className="font-semibold text-ink-strong underline underline-offset-2"
      >
        Try again
      </button>
    </p>
  );
}
