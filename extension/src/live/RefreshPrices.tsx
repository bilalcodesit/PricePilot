import { useState } from 'react';
import type { LiveListingView } from '@pricepilot/shared';
import { Button, cn } from '@pricepilot/ui';
import { refreshOutcome, refreshStart, type RefreshStart } from './wording';

/** The "Refresh prices" button, with what it's doing and, once finished, what it did. */
export function RefreshPrices({
  listings,
  onRefresh,
  className,
}: {
  /** Every page the button covers. */
  listings: readonly LiveListingView[];
  /** Resolves to whether the server accepted it. */
  onRefresh: () => Promise<boolean>;
  className?: string;
}) {
  const [start, setStart] = useState<RefreshStart | null>(null);
  const [asking, setAsking] = useState(false);
  const left = listings.filter((l) => l.checking).length;
  const busy = asking || left > 0;

  async function refresh() {
    if (busy) return;
    setAsking(true);
    setStart(refreshStart(listings));
    if (!(await onRefresh())) setStart(null);
    setAsking(false);
  }

  return (
    <div className={cn('flex flex-wrap items-center gap-x-4 gap-y-2', className)}>
      {/* aria-disabled, not disabled, so keyboard focus isn't lost. */}
      <Button onClick={() => void refresh()} aria-disabled={busy} className="aria-disabled:cursor-default aria-disabled:bg-gray-600">
        {busy ? 'Checking prices…' : 'Refresh prices'}
      </Button>
      <p role="status" className="flex-1 basis-52 text-sm empty:hidden text-ink">
        {left > 0
          ? `${left} page${left === 1 ? '' : 's'} left to check. We ask each shop at most once every 10 seconds, so this can take a while.`
          : !busy && start && refreshOutcome(start, listings)}
      </p>
    </div>
  );
}
