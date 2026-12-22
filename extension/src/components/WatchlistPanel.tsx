import { useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import {
  describeWatchlistItem,
  formatMoney,
  formatRelativeTime,
  isTargetReached,
  type DataMode,
  type WatchlistEntry,
} from '@pricepilot/shared';
import {
  Card,
  DataSourceBadge,
  DealScorePill,
  EmptyState,
  Notice,
  RetailerLink,
  Spinner,
  useAccount,
  useWatchlist,
} from '@pricepilot/ui';
import { messageOf } from '../services/errors';
import { SyncError } from './SyncError';

const TITLE = 'line-clamp-2 text-left text-sm font-semibold leading-snug text-ink-strong hover:underline';

function Title({ entry, onOpen }: { entry: WatchlistEntry; onOpen: (productId: string) => void }) {
  if (entry.url) return <RetailerLink href={entry.url} className={TITLE} title="Open the shop's page">{entry.title}</RetailerLink>;
  if (entry.view) {
    return (
      <button type="button" onClick={() => onOpen(entry.item.productId)} className={TITLE}>
        {entry.title}
      </button>
    );
  }
  return <p className="text-sm text-ink-muted">This product can't be shown at the moment.</p>;
}

function Row({
  entry,
  busy,
  onOpen,
  onRemove,
}: {
  entry: WatchlistEntry;
  busy: boolean;
  onOpen: (productId: string) => void;
  onRemove: () => void;
}) {
  const { item, price, source, seenAt, retailerName, view } = entry;
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <Title entry={entry} onOpen={onOpen} />
        {price !== null && source && (
          <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted">
            <span className="numerals text-lg leading-none text-ink-strong">{formatMoney(price)}</span>
            {retailerName && <span>{view ? `Best price: ${retailerName}` : retailerName}</span>}
            <DataSourceBadge source={source} />
            {seenAt && <span>{formatRelativeTime(seenAt)}</span>}
          </p>
        )}
        {(view || item.targetPrice !== null) && (
          <p className="mt-1.5 flex flex-wrap items-center gap-x-3 text-xs text-ink-muted">
            {item.targetPrice !== null && (
              <span>
                Target {formatMoney(item.targetPrice)}
                {isTargetReached(item, price) && <strong className="font-semibold text-accent-700"> reached</strong>}
              </span>
            )}
            {view && <DealScorePill deal={view.dealScore} />}
          </p>
        )}
      </div>
      <button
        type="button"
        onClick={onRemove}
        disabled={busy}
        className="-mr-2 -mt-1.5 flex size-8 shrink-0 items-center justify-center rounded-control text-gray-500 hover:bg-danger-50 hover:text-danger-700 disabled:opacity-40"
        aria-label={`Remove ${entry.title ?? 'product'} from watchlist`}
        title="Remove"
      >
        <Trash2 className="size-4" />
      </button>
    </li>
  );
}

/** Compact watchlist for the side panel. */
export function WatchlistPanel({ mode, onOpen }: { mode: DataMode; onOpen: (productId: string) => void }) {
  const watchlist = useWatchlist();
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  // Once the account can be reached again, an old failure is out of date.
  const { sync } = useAccount();
  const lastSync = useRef(sync.status);
  useEffect(() => {
    if (lastSync.current === 'error' && sync.status !== 'error') setError(null);
    lastSync.current = sync.status;
  }, [sync.status]);

  async function remove(productId: string) {
    setError(null);
    setRemoving(productId);
    try {
      await watchlist.remove(productId);
    } catch (e) {
      setError(messageOf(e, "We couldn't remove that product. Please try again."));
    } finally {
      setRemoving(null);
    }
  }

  if (watchlist.loading) {
    return (
      <div className="flex justify-center py-10">
        <Spinner />
      </div>
    );
  }

  return (
    <>
      {error && <Notice tone="danger">{error}</Notice>}
      <Card>
        {watchlist.items.length === 0 ? (
          <EmptyState
            title="Your watchlist is empty"
            description="Open a product at Currys and save it. The price you saw will be kept here."
          />
        ) : (
          <ul className="divide-y divide-line">
            {watchlist.items.map((item) => (
              <Row
                key={item.productId}
                entry={describeWatchlistItem(item, mode)}
                busy={removing !== null}
                onOpen={onOpen}
                onRemove={() => void remove(item.productId)}
              />
            ))}
          </ul>
        )}
      </Card>
      {/* A failed removal has already said why. */}
      {!error && <SyncError />}
    </>
  );
}
