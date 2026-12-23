import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Trash2 } from 'lucide-react';
import {
  DETECTABLE_RETAILERS,
  RETAILERS,
  describeWatchlistItem,
  formatMoney,
  formatRelativeTime,
  isTargetReached,
  validateTargetPriceInput,
  type DataMode,
  type MinorUnits,
  type WatchlistEntry,
} from '@pricepilot/shared';
import {
  Button,
  Card,
  DataSourceBadge,
  DealScorePill,
  EmptyState,
  Input,
  Notice,
  RetailerLink,
  Spinner,
  useAccount,
  useWatchlist,
} from '@pricepilot/ui';
import { HiddenSamples } from '../live/HiddenSamples';
import { joinNames } from '../live/wording';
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

type Change = (action: () => Promise<void>) => Promise<boolean>;
const SMALL_LINK = 'font-semibold text-ink-strong underline underline-offset-2';

/** Set or change a target price in place. Stays open if saving fails. */
function TargetForm({
  id,
  current,
  name,
  onSave,
  onClose,
}: {
  id: string;
  current: MinorUnits | null;
  name: string;
  onSave: (target: MinorUnits) => Promise<boolean>;
  onClose: () => void;
}) {
  const [value, setValue] = useState(current === null ? '' : (current / 100).toFixed(2));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const r = validateTargetPriceInput(value);
    if (!r.ok) return setError(r.message);
    setError(null);
    setBusy(true);
    const ok = await onSave(r.value);
    setBusy(false);
    if (ok) onClose();
  }

  return (
    <form onSubmit={(e) => void submit(e)} onKeyDown={(e) => e.key === 'Escape' && onClose()} noValidate className="mt-2 flex items-start gap-2">
      <Input
        name={`target-${id}`}
        aria-label={`Target price for ${name}`}
        prefix="£"
        inputMode="decimal"
        autoComplete="off"
        maxLength={12}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        error={error}
        className="min-w-0 flex-1"
        autoFocus
      />
      <Button type="submit" size="sm" className="mt-1" aria-disabled={busy}>Save</Button>
      <Button variant="ghost" size="sm" className="mt-1" onClick={onClose}>Cancel</Button>
    </form>
  );
}

function Row({
  entry,
  busy,
  onOpen,
  onRemove,
  change,
}: {
  entry: WatchlistEntry;
  busy: boolean;
  onOpen: (productId: string) => void;
  onRemove: () => void;
  change: Change;
}) {
  const watchlist = useWatchlist();
  // null until first opened, so focus only returns to the button after the form closes.
  const [editing, setEditing] = useState<boolean | null>(null);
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
        {(view || price !== null || item.targetPrice !== null) && (
          <p className="mt-1.5 flex flex-wrap items-center gap-x-3 text-xs text-ink-muted">
            {item.targetPrice !== null && (
              <span>
                Target {formatMoney(item.targetPrice)}
                {isTargetReached(item, price) && <strong className="font-semibold text-accent-700"> reached</strong>}
                {!item.alertActive && ' (paused)'}
              </span>
            )}
            {!editing && (
              <button type="button" autoFocus={editing === false} onClick={() => setEditing(true)} className={SMALL_LINK}>
                {item.targetPrice === null ? 'Set target' : 'Edit'}
              </button>
            )}
            {!editing && item.targetPrice !== null && (
              <>
                <button type="button" className={SMALL_LINK} onClick={() => void change(() => watchlist.setActive(item.productId, !item.alertActive))}>
                  {item.alertActive ? 'Pause' : 'Resume'}
                </button>
                <button type="button" className={SMALL_LINK} onClick={() => void change(() => watchlist.setTarget(item.productId, null))}>
                  Remove target
                </button>
              </>
            )}
            {view && <DealScorePill deal={view.dealScore} />}
          </p>
        )}
        {editing && (
          <TargetForm
            id={item.productId}
            current={item.targetPrice}
            name={entry.title ?? 'this product'}
            onSave={(t) => change(() => watchlist.setTarget(item.productId, t))}
            onClose={() => setEditing(false)}
          />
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
  const [busy, setBusy] = useState(false);

  // Once the account can be reached again, an old failure is out of date.
  const { sync } = useAccount();
  const lastSync = useRef(sync.status);
  useEffect(() => {
    if (lastSync.current === 'error' && sync.status !== 'error') setError(null);
    lastSync.current = sync.status;
  }, [sync.status]);

  /** Resolves to whether it worked. A failure is shown above the list. */
  const change: Change = async (action) => {
    if (busy) return false;
    setError(null);
    setBusy(true);
    try {
      await action();
      return true;
    } catch (e) {
      setError(messageOf(e, "We couldn't update your watchlist. Please try again."));
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (watchlist.loading) {
    return (
      <div className="flex justify-center py-10">
        <Spinner />
      </div>
    );
  }

  // Samples saved in demo mode have no place among real prices. They're kept, just not shown.
  const shown = mode === 'live' ? watchlist.items.filter((i) => i.detected) : watchlist.items;

  return (
    <>
      {error && <Notice tone="danger">{error}</Notice>}
      <Card>
        {shown.length === 0 ? (
          <EmptyState
            title="Your watchlist is empty"
            description={`Open a product at ${joinNames(DETECTABLE_RETAILERS.map((id) => RETAILERS[id].name), 'or')} and save it. The price you saw will be kept here.`}
          />
        ) : (
          <ul className="divide-y divide-line">
            {shown.map((item) => (
              <Row
                key={item.productId}
                entry={describeWatchlistItem(item, mode)}
                busy={busy}
                onOpen={onOpen}
                change={change}
                onRemove={() => void change(() => watchlist.remove(item.productId))}
              />
            ))}
          </ul>
        )}
      </Card>
      <HiddenSamples count={watchlist.items.length - shown.length} />
      {/* A failed removal has already said why. */}
      {!error && <SyncError />}
    </>
  );
}
