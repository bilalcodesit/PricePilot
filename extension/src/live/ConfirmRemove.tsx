import { useEffect, useRef, useState } from 'react';
import { Button } from '@pricepilot/ui';

/** A Remove button that asks first. Focus starts on "Keep it", and Escape backs out. */
export function ConfirmRemove({
  label,
  name,
  question,
  onConfirm,
}: {
  label: string;
  /** For screen readers, when several of these are on the page. */
  name?: string;
  question: string;
  /** Resolves to whether it worked. On success this button is usually gone. */
  onConfirm: () => Promise<boolean>;
}) {
  // null until first opened, so focus only comes back to the button after the question closes.
  const [asking, setAsking] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const keep = useRef<HTMLDivElement>(null);
  const open = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (asking !== null) (asking ? keep : open).current?.querySelector('button')?.focus();
  }, [asking]);

  async function confirm() {
    if (busy) return;
    setBusy(true);
    const ok = await onConfirm();
    setBusy(false);
    if (!ok) setAsking(false);
  }

  if (!asking) {
    return (
      <div ref={open}>
        <Button variant="ghost" size="sm" className="-ml-3" aria-label={name} onClick={() => setAsking(true)}>
          {label}
        </Button>
      </div>
    );
  }
  return (
    <div role="group" aria-label={question} onKeyDown={(e) => e.key === 'Escape' && setAsking(false)}>
      <p className="text-sm text-ink-strong">{question}</p>
      <div className="mt-2 flex gap-2" ref={keep}>
        <Button variant="secondary" size="sm" onClick={() => setAsking(false)}>
          Keep it
        </Button>
        <Button variant="danger" size="sm" aria-disabled={busy} onClick={() => void confirm()}>
          {busy ? 'Removing…' : 'Yes, remove'}
        </Button>
      </div>
    </div>
  );
}
