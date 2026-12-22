import type { ReactNode } from 'react';
import { EmptyState, useAccount } from '@pricepilot/ui';

/** "Nothing here yet", unless there's a problem with the account: then we don't know, so say that. */
export function NothingSaved(props: { title: string; description: ReactNode; action?: ReactNode }) {
  const { state, sync } = useAccount();
  if (state.status === 'signed_in' && sync.status === 'error') {
    return (
      <EmptyState
        title="We can't be sure what's saved here"
        description="There's a problem with your account, so something may be missing. See the message at the top of the page."
      />
    );
  }
  return <EmptyState {...props} />;
}
