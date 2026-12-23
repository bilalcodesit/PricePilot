import { useState, type FormEvent } from 'react';
import { validateTargetPriceInput, type MinorUnits } from '@pricepilot/shared';
import { Button, Input } from '@pricepilot/ui';

/** Set or change a target price in place. Stays open if saving fails. */
export function TargetForm({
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
