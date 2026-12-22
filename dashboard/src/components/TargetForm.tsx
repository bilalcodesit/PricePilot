import { useState, type FormEvent } from 'react';
import { validateTargetPriceInput, type MinorUnits } from '@pricepilot/shared';
import { Button, Input, cn, useWatchlist } from '@pricepilot/ui';
import { useSave } from './saving';

/** Set or change one saved product's target price in place. Stays open if saving fails. */
export function TargetForm({
  productId,
  current,
  onClose,
  showCancel,
}: {
  productId: string;
  current: MinorUnits | null;
  onClose: () => void;
  /** For the watchlist table: adds Cancel, and stacks the buttons to keep the column narrow. */
  showCancel?: boolean;
}) {
  const watchlist = useWatchlist();
  const save = useSave();
  const [value, setValue] = useState(current === null ? '' : (current / 100).toFixed(2));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const r = validateTargetPriceInput(value);
    if (!r.ok) return setError(r.message);
    setError(null);
    setBusy(true);
    const saved = await save(() => watchlist.setTarget(productId, r.value));
    setBusy(false);
    if (saved) onClose();
  }

  return (
    <form
      onSubmit={submit}
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
      noValidate
      className={cn('mt-1 flex items-start gap-2', showCancel && 'w-40 flex-wrap')}
    >
      <Input
        name={`edit-${productId}`}
        aria-label="New target price"
        prefix="£"
        inputMode="decimal"
        autoComplete="off"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        error={error}
        maxLength={12}
        className={showCancel ? 'w-full' : 'flex-1'}
        autoFocus
      />
      <Button type="submit" size="sm" className={showCancel ? undefined : 'mt-1'} disabled={busy}>
        Save
      </Button>
      {showCancel && (
        <Button variant="ghost" size="sm" onClick={onClose}>
          Cancel
        </Button>
      )}
    </form>
  );
}
