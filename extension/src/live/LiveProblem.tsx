import { useState } from 'react';
import { Button, Card, Spinner } from '@pricepilot/ui';
import { ServerHelp } from './ServerHelp';
import type { Live } from './useLive';

/**
 * What to show when the local server hasn't answered: a spinner at first, then
 * what's wrong and what to do. Nothing once all is well. If there are already
 * prices in the panel, put this above them: it says they may be out of date.
 */
export function LiveProblem({ live, loadingLabel }: { live: Pick<Live<unknown>, 'data' | 'error' | 'reload'>; loadingLabel: string }) {
  const [trying, setTrying] = useState(false);
  const [tries, setTries] = useState(0);
  const { data, error } = live;

  if (!error) {
    return data === null ? (
      <Card className="flex justify-center py-10">
        <Spinner label={loadingLabel} />
      </Card>
    ) : null;
  }

  async function tryAgain() {
    if (trying) return;
    setTrying(true);
    const ok = await live.reload();
    setTrying(false);
    setTries((n) => (ok ? 0 : n + 1));
  }

  const notRunning = error.code === 'not_running';
  const action = (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {/* aria-disabled, not disabled, so keyboard focus isn't lost. */}
      <Button size="sm" onClick={() => void tryAgain()} aria-disabled={trying}>
        {trying ? 'Trying again…' : 'Try again'}
      </Button>
      <span role="status" className="text-sm text-ink-muted">
        {!trying && tries > 0 && (notRunning ? "It still isn't running." : "That didn't work.")}
      </span>
    </div>
  );
  return (
    <Card className="p-4">
      {notRunning ? (
        <ServerHelp
          purpose="Real prices come from a small server on this computer."
          note={data !== null && 'Until then, the prices below may be out of date.'}
          action={action}
        />
      ) : (
        <>
          <h2 className="text-base font-bold text-ink-strong">We couldn't load this</h2>
          <p className="mb-3 mt-1 text-sm">{error.message}</p>
          {action}
        </>
      )}
    </Card>
  );
}
