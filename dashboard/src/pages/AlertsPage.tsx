import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { BellOff } from 'lucide-react';
import {
  formatMoney,
  isTargetReached,
  validateTargetPriceInput,
  type ProductView,
  type WatchlistItem,
} from '@pricepilot/shared';
import { Badge, Button, Card, CardHeader, EmptyState, Input, Spinner, Switch, useWatchlist } from '@pricepilot/ui';
import { PageBody, PageHeader } from '../components/Layout';
import { ProductCell, UnavailableProductCell } from '../components/ProductCell';
import { useProductRows } from '../hooks/useProducts';

function AlertRow({ item, view }: { item: WatchlistItem; view: ProductView | null }) {
  const watchlist = useWatchlist();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(((item.targetPrice ?? 0) / 100).toFixed(2));
  const [error, setError] = useState<string | null>(null);
  const best = view?.cheapest?.comparableAmount ?? null;
  const reached = isTargetReached(item, best);

  async function save(e: FormEvent) {
    e.preventDefault();
    const r = validateTargetPriceInput(value);
    if (!r.ok) return setError(r.message);
    setError(null);
    await watchlist.setTarget(item.productId, r.value);
    setEditing(false);
  }

  return (
    <li className="flex flex-col gap-4 px-5 py-4 lg:flex-row lg:items-center">
      <div className="min-w-0 flex-1">
        {view ? <ProductCell product={view.product} /> : <UnavailableProductCell productId={item.productId} />}
      </div>

      <div className="flex flex-wrap items-center gap-6">
        <div className="w-28">
          <p className="text-xs text-ink-muted">Best price now</p>
          <p className="numerals text-lg leading-tight text-ink-strong">{best ? formatMoney(best) : '—'}</p>
        </div>

        <div className="w-56">
          <p className="text-xs text-ink-muted">Target price</p>
          {editing ? (
            <form onSubmit={save} noValidate className="mt-1 flex items-start gap-2">
              <Input
                name={`edit-${item.productId}`}
                aria-label="New target price"
                prefix="£"
                inputMode="decimal"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                error={error}
                maxLength={12}
                className="flex-1"
                autoFocus
              />
              <Button type="submit" size="sm" className="mt-1">
                Save
              </Button>
            </form>
          ) : (
            <p className="flex items-center gap-2">
              <span className="numerals text-lg leading-tight text-ink-strong">{formatMoney(item.targetPrice!)}</span>
              <button type="button" onClick={() => setEditing(true)} className="text-xs font-medium text-ink-strong underline underline-offset-2">
                Edit
              </button>
            </p>
          )}
        </div>

        <div className="w-32">
          {reached ? (
            <Badge tone="success">Target reached</Badge>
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
            onChange={(on) => void watchlist.setActive(item.productId, on)}
          />
        </div>

        <Button variant="ghost" size="sm" leadingIcon={<BellOff />} onClick={() => void watchlist.setTarget(item.productId, null)}>
          Remove
        </Button>
      </div>
    </li>
  );
}

export function AlertsPage() {
  const watchlist = useWatchlist();
  const alerts = watchlist.items.filter((i) => i.targetPrice !== null);
  const rows = useProductRows(alerts.map((a) => a.productId));

  return (
    <>
      <PageHeader title="Price alerts" description="We'll notify you when a product drops to your target price." />
      <PageBody>
        <Card className="overflow-hidden">
          <CardHeader title="Your alerts" description={`${alerts.length} alert${alerts.length === 1 ? '' : 's'}`} />
          {watchlist.loading ? (
            <div className="flex justify-center py-12">
              <Spinner />
            </div>
          ) : alerts.length === 0 ? (
            <EmptyState
              title="No price alerts yet"
              description={
                <>
                  Open any product and set a target price.{' '}
                  <Link to="/products" className="font-medium text-ink-strong underline underline-offset-2">
                    Browse products
                  </Link>
                </>
              }
            />
          ) : (
            <ul className="mt-3 divide-y divide-line border-t border-line">
              {alerts.map((item) => (
                <AlertRow key={item.productId} item={item} view={rows.find((r) => r.productId === item.productId)?.view ?? null} />
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader title="Alert history" description="Notifications we've sent you." />
          <EmptyState
            title="No alerts sent yet"
            description="Alert notifications are sent by scheduled price checks, which are switched on in a later milestone. Sent alerts will be listed here."
          />
        </Card>
      </PageBody>
    </>
  );
}
