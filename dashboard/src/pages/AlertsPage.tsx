import { useState } from 'react';
import { Link } from 'react-router';
import { BellOff } from 'lucide-react';
import { formatMoney, isTargetReached } from '@pricepilot/shared';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  DataSourceBadge,
  EmptyState,
  Spinner,
  Switch,
  useWatchlist,
} from '@pricepilot/ui';
import { PageBody, PageHeader } from '../components/Layout';
import { NothingSaved } from '../components/NothingSaved';
import { SavedProductCell } from '../components/ProductCell';
import { TargetForm } from '../components/TargetForm';
import { useSave } from '../components/saving';
import { DATA_MODE } from '../config';
import { useSavedRows, type SavedRow } from '../hooks/useProducts';
import { HiddenSamples } from '../live/HiddenSamples';

const LIVE = DATA_MODE === 'live';

function AlertRow({ row }: { row: SavedRow }) {
  const watchlist = useWatchlist();
  const save = useSave();
  // null until first opened, so focus only returns to the button after the form closes.
  const [editing, setEditing] = useState<boolean | null>(null);
  const { item, price, isReal } = row;
  const reached = isTargetReached(item, price);

  return (
    <li className="flex flex-col gap-4 px-5 py-4 lg:flex-row lg:items-center">
      <div className="min-w-0 flex-1">
        <SavedProductCell entry={row} />
      </div>

      <div className="flex flex-wrap items-center gap-6">
        <div className="w-28">
          <p className="text-xs text-ink-muted">{isReal ? 'Last seen price' : 'Best price now'}</p>
          <p className="numerals text-lg leading-tight text-ink-strong">{price ? formatMoney(price) : '—'}</p>
          {isReal && row.source && <DataSourceBadge source={row.source} className="mt-1 text-ink-muted" />}
        </div>

        <div className="w-56">
          <p className="text-xs text-ink-muted">Target price</p>
          {editing ? (
            <TargetForm productId={item.productId} current={item.targetPrice} onClose={() => setEditing(false)} />
          ) : (
            <p className="flex items-center gap-2">
              <span className="numerals text-lg leading-tight text-ink-strong">{formatMoney(item.targetPrice!)}</span>
              <button type="button" autoFocus={editing === false} onClick={() => setEditing(true)} className="text-xs font-medium text-ink-strong underline underline-offset-2">
                Edit
              </button>
            </p>
          )}
        </div>

        <div className="w-32">
          {reached ? (
            <>
              <Badge tone="success">Target reached</Badge>
              {isReal && <p className="mt-1 text-xs text-ink-muted">at the last seen price</p>}
            </>
          ) : item.alertActive ? (
            <Badge tone="info" dot>
              Watching
            </Badge>
          ) : (
            <Badge dot>Paused</Badge>
          )}
        </div>

        <div className="w-24">
          <Switch
            id={`active-${item.productId}`}
            label={<span className="sr-only">Alert active</span>}
            checked={item.alertActive}
            onChange={(on) => void save(() => watchlist.setActive(item.productId, on))}
          />
        </div>

        <Button variant="ghost" size="sm" leadingIcon={<BellOff />} onClick={() => void save(() => watchlist.setTarget(item.productId, null))}>
          Remove
        </Button>
      </div>
    </li>
  );
}

export function AlertsPage() {
  const watchlist = useWatchlist();
  const all = useSavedRows(watchlist.items).filter((r) => r.item.targetPrice !== null);
  const alerts = LIVE ? all.filter((r) => r.isReal) : all;

  return (
    <>
      <PageHeader title="Price alerts" description={
          LIVE
            ? 'Target prices for products you saved with the extension. PricePilot doesn\'t send notifications yet.'
            : "We'll notify you when a product drops to your target price."
        } />
      <PageBody>
        <Card className="overflow-hidden">
          <CardHeader title="Your alerts" description={`${alerts.length} alert${alerts.length === 1 ? '' : 's'}`} />
          {watchlist.loading ? (
            <div className="flex justify-center py-12">
              <Spinner />
            </div>
          ) : alerts.length === 0 ? (
            <NothingSaved
              title="No price alerts yet"
              description={
                LIVE ? (
                  <>
                    Choose Set alert next to a product on your{' '}
                    <Link to="/watchlist" className="font-medium text-ink-strong underline underline-offset-2">
                      watchlist
                    </Link>
                    . Products you track by address can't have a target price.
                  </>
                ) : <>
                  Open any product and set a target price, or choose Set alert on your watchlist.{' '}
                  <Link to="/products" className="font-medium text-ink-strong underline underline-offset-2">
                    Browse products
                  </Link>
                </>
              }
            />
          ) : (
            <ul className="mt-3 divide-y divide-line border-t border-line">
              {alerts.map((row) => (
                <AlertRow key={row.item.productId} row={row} />
              ))}
            </ul>
          )}
          {alerts.some((r) => r.isReal) && (
            <p className="border-t border-line px-5 py-3 text-xs text-ink-muted">
              For products saved from a shop's page, we go by the price you last saw. Open the page again with the
              PricePilot extension to update it.
            </p>
          )}
        </Card>

        {!watchlist.loading && <HiddenSamples count={all.length - alerts.length} />}

        <Card>
          <CardHeader title="Alert history" description="Notifications we've sent you." />
          <EmptyState
            title="No alerts sent yet"
            description="Notifications aren't switched on yet. Once they are, the ones we send will be listed here."
          />
        </Card>
      </PageBody>
    </>
  );
}
