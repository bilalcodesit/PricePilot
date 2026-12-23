import { useState } from 'react';
import type { DataMode, LiveClient } from '@pricepilot/shared';
import { Button, Card, Notice, useAccount } from '@pricepilot/ui';
import { SERVER_COMMAND, SUPPORTED_SHOPS } from '../live/wording';
import { messageOf } from '../services/errors';
import { LiveSwitches } from './LiveSwitches';

const Code = ({ children }: { children: string }) => <code className="whitespace-nowrap font-semibold text-ink-strong">{children}</code>;
const HEADING = 'text-base font-bold text-ink-strong';

/** Removes everything saved in this browser. Only offered while nobody is signed in: it would take the account's copy too. */
function ClearSaved({ mode }: { mode: DataMode }) {
  const [confirming, setConfirming] = useState(false);
  const [cleared, setCleared] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function clear() {
    setError(null);
    try {
      await chrome.storage.local.clear();
      setCleared(true);
    } catch (e) {
      setError(messageOf(e, "We couldn't clear your saved data. Please try again."));
    }
    setConfirming(false);
  }

  return (
    <div className="mt-3">
      {cleared && <Notice tone="success" className="mb-3">{mode === 'live' ? 'Your watchlist, its targets and your notification setting have been removed. Notifications are on again.' : 'Your watchlist and targets have been removed.'}</Notice>}
      {error && <Notice tone="danger" className="mb-3">{error}</Notice>}
      {confirming ? (
        <div role="group" aria-label="Clear saved data?" onKeyDown={(e) => e.key === 'Escape' && setConfirming(false)}>
          <p className="text-sm text-ink-strong">{mode === 'live'
              ? "Remove your watchlist, its targets and your notification setting from this browser? This can't be undone."
              : "Remove your watchlist and targets from this browser? This can't be undone."}</p>
          <div className="mt-2 flex gap-2">
            <Button variant="secondary" size="sm" autoFocus onClick={() => setConfirming(false)}>Keep it</Button>
            <Button variant="danger" size="sm" onClick={() => void clear()}>Yes, remove</Button>
          </div>
        </div>
      ) : (
        <Button variant="danger" size="sm" onClick={() => { setCleared(false); setConfirming(true); }}>Clear saved data</Button>
      )}
    </div>
  );
}

/** Opened from the header. What mode this is, how prices are watched, and where things are kept. */
export function SettingsPanel({ mode, client }: { mode: DataMode; client: LiveClient }) {
  const { state } = useAccount();
  return (
    <>
      <Card className="p-4">
        <h2 className={HEADING}>{mode === 'live' ? 'Live mode' : 'Demo mode'}</h2>
        <p className="mt-1 text-sm">
          {mode === 'live' ? (
            <>
              Prices are real, read from {SUPPORTED_SHOPS} pages you add. They come from a small server on this computer, which
              you start with <Code>{SERVER_COMMAND}</Code>. It's for personal use only. Sample prices are never mixed in.
            </>
          ) : (
            <>
              Comparisons use made-up sample prices, always labelled. Live mode shows real prices from {SUPPORTED_SHOPS} pages you
              add, and is for personal use only. The two are never mixed.
            </>
          )}
        </p>
        <p className="mt-2 text-xs text-ink-muted">
          To change mode, edit <Code>VITE_PRICEPILOT_MODE</Code> in the project's .env file, then rebuild and reload the extension.
        </p>
      </Card>

      {mode === 'live' && <LiveSwitches client={client} />}

      <Card className="p-4">
        <h2 className={HEADING}>Your saved data</h2>
        {state.status === 'signed_in' ? (
          <p className="mt-1 text-sm">
            Your watchlist and targets are kept in your account. To remove them from this browser only, sign out under Account.
          </p>
        ) : (
          <>
            <p className="mt-1 text-sm">Your watchlist and targets are kept in this browser.</p>
            {state.status !== 'loading' && <ClearSaved mode={mode} />}
          </>
        )}
        {mode === 'live' && (
          <p className="mt-3 border-t border-line pt-3 text-sm">
            Products you compare, their targets and their price history, are kept by the price server in the project's <Code>data</Code> folder.
            Clearing this browser leaves them alone. Remove them one at a time under Compare.
          </p>
        )}
      </Card>
    </>
  );
}
