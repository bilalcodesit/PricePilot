import { useState } from 'react';
import { formatMoney, type LiveProductView, type MinorUnits } from '@pricepilot/shared';
import { Button, Card } from '@pricepilot/ui';
import { TargetForm } from '../components/TargetForm';
import { useNotificationSetting } from '../hooks/useNotificationSetting';
import type { Live } from './useLive';
import { productName, targetText } from './wording';

/** The price the owner is waiting for, how close it is, and what happens when it gets there. */
export function TargetPrice({ view, live }: { view: LiveProductView; live: Live<LiveProductView> }) {
  const { target } = view;
  const notifications = useNotificationSetting();
  // null until first opened, so focus only comes back to the button after the form closes.
  const [editing, setEditing] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const state = targetText(view);

  async function change(amount: MinorUnits | null) {
    if (busy) return false;
    setBusy(true);
    setDone(null);
    const ok = await live.run(async (c) => live.set(await c.setTarget(view.id, amount)));
    setBusy(false);
    if (ok) setDone(amount === null ? 'Target removed.' : 'Target saved.');
    return ok;
  }
  function edit() {
    setDone(null);
    setEditing(true);
  }

  return (
    <Card className="p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-base font-bold text-ink-strong">Target price</h3>
        {target && !editing && <span className="numerals text-2xl leading-none text-ink-strong">{formatMoney(target.amount)}</span>}
      </div>
      {!editing && (
        <p className="mt-1 text-sm">
          {state ? <span className={state.reached ? 'font-semibold text-accent-700' : undefined}>{state.text}</span> : "Set the price you're waiting for."}
        </p>
      )}
      {editing ? (
        <TargetForm id={view.id} current={target?.amount ?? null} name={productName(view)} onSave={change} onClose={() => setEditing(false)} />
      ) : (
        <div className="mt-3 flex items-center gap-1">
          <Button variant="secondary" size="sm" autoFocus={editing === false} onClick={edit}>
            {target ? 'Change target' : 'Set target'}
          </Button>
          {target && (
            <Button
              variant="ghost"
              size="sm"
              aria-disabled={busy}
              onClick={(e) => {
                const stay = e.currentTarget.previousElementSibling as HTMLElement | null;
                void change(null).then((ok) => ok && stay?.focus());
              }}
            >
              Remove target
            </Button>
          )}
        </div>
      )}
      <p role="status" className="mt-2 text-sm empty:hidden">{done}</p>
      {notifications.on !== null && (
        <p className="mt-2 text-xs text-ink-muted">
          {notifications.on
            ? 'PricePilot tells you with a Chrome notification when the price falls to your target, while Chrome and the price server are open.'
            : "Notifications are switched off in Settings, so PricePilot won't tell you when the price falls to your target. You'll see it here."}
        </p>
      )}
    </Card>
  );
}
