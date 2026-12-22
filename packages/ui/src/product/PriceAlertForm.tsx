import { useEffect, useState, type FormEvent } from 'react';
import { BellRing, BellOff, CircleCheck } from 'lucide-react';
import {
  formatMoney,
  isTargetReached,
  validateTargetPriceInput,
  type MinorUnits,
  type WatchlistItem,
} from '@pricepilot/shared';
import { Button } from '../components/Button';
import { Card, CardBody, CardHeader } from '../components/Card';
import { Input } from '../components/Input';
import { Badge } from '../components/Badge';

export interface PriceAlertFormProps {
  productId: string;
  item: WatchlistItem | undefined;
  /** Best current price (pence) used to check the target and suggest one. */
  currentPrice: MinorUnits | null;
  /** What `currentPrice` is, for the hint under the box. */
  priceLabel?: string;
  /** Resolve to false if saving failed, so the form doesn't say "Saved". The caller shows why. */
  onSave: (target: MinorUnits) => Promise<boolean>;
  onClear: () => void;
  className?: string;
}

/** Create, edit or remove a target-price alert for one product. */
export function PriceAlertForm({
  productId,
  item,
  currentPrice,
  priceLabel = 'Best price now',
  onSave,
  onClear,
  className,
}: PriceAlertFormProps) {
  const existing = item?.targetPrice ?? null;
  const [value, setValue] = useState(existing ? (existing / 100).toFixed(2) : '');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setValue(existing ? (existing / 100).toFixed(2) : '');
    setError(null);
  }, [existing, productId]);

  const suggestion = currentPrice ? Math.floor((currentPrice * 0.9) / 100) * 100 - 1 : null;
  const reached = item ? isTargetReached(item, currentPrice) : false;

  async function submit(e: FormEvent) {
    e.preventDefault();
    const result = validateTargetPriceInput(value);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setError(null);
    if (!(await onSave(result.value))) return;
    setSaved(true);
    window.setTimeout(() => setSaved(false), 2000);
  }

  return (
    <Card className={className}>
      <CardHeader
        title="Price alert"
        description="Pick the price you'd be happy to pay."
        action={
          existing ? (
            reached ? (
              <Badge tone="success" icon={<CircleCheck />}>Target reached</Badge>
            ) : (
              <Badge tone={item?.alertActive ? 'info' : 'neutral'} dot>
                {item?.alertActive ? 'Active' : 'Paused'}
              </Badge>
            )
          ) : undefined
        }
      />
      <CardBody>
        <form onSubmit={submit} noValidate className="flex items-start gap-2">
          <Input
            name={`target-${productId}`}
            aria-label="Target price in pounds"
            inputMode="decimal"
            autoComplete="off"
            prefix="£"
            placeholder={suggestion ? (suggestion / 100).toFixed(2) : '0.00'}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            error={error}
            hint={
              currentPrice
                ? `${priceLabel}: ${formatMoney(currentPrice)}`
                : undefined
            }
            className="flex-1"
            maxLength={12}
          />
          <Button type="submit" leadingIcon={<BellRing />}>
            {saved ? 'Saved' : existing ? 'Update' : 'Set alert'}
          </Button>
        </form>
        {existing !== null && (
          <button
            type="button"
            onClick={onClear}
            className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted hover:text-danger-700"
          >
            <BellOff className="size-3.5" /> Remove alert
          </button>
        )}
      </CardBody>
    </Card>
  );
}
