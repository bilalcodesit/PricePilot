import { useState } from 'react';
import { Button, Card, EmptyState, Spinner } from '@pricepilot/ui';
import type { Live } from './useLive';
import { SERVER_COMMAND } from './wording';

/**
 * What to show when the local server hasn't answered: a spinner at first, then
 * what's wrong and what to do. Nothing once all is well. If there are already
 * prices on the page, put this above them: it says they may be out of date.
 */
export function LiveProblem({ live, loadingLabel = 'Loading' }: { live: Pick<Live<unknown>, 'data' | 'error' | 'reload'>; loadingLabel?: string }) {
  const [trying, setTrying] = useState(false);
  const [tries, setTries] = useState(0);
  const { data, error } = live;

  if (!error) {
    return data === null ? (
      <Card className="flex justify-center py-12">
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
  return (
    <Card>
      <EmptyState
        title={notRunning ? "The PricePilot server isn't running" : "We couldn't load this"}
        description={
          notRunning ? (
            <>
              Real prices come from a small server on this computer. Open a terminal in the PricePilot folder, type this and
              press Enter:
              <code className="my-3 block w-fit rounded-control border border-line bg-canvas px-3 py-2 font-mono text-sm text-ink-strong">
                {SERVER_COMMAND}
              </code>
              Leave that window open while you use PricePilot.
              {data !== null && ' Until then, the prices below may be out of date.'}
            </>
          ) : (
            error.message
          )
        }
        action={
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {/* aria-disabled, not disabled, so keyboard focus isn't lost. */}
            <Button size="sm" onClick={() => void tryAgain()} aria-disabled={trying}>
              {trying ? 'Trying again…' : 'Try again'}
            </Button>
            <span role="status" className="text-sm text-ink-muted">
              {!trying && tries > 0 && (notRunning ? "It still isn't running." : "That didn't work.")}
            </span>
          </div>
        }
      />
    </Card>
  );
}
