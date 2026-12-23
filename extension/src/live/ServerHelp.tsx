import type { ReactNode } from 'react';
import { SERVER_COMMAND } from './wording';

/** How to start the local price server, and what to check if it is already running. */
export function ServerHelp({ purpose, note, action }: { purpose: string; note?: ReactNode; action: ReactNode }) {
  return (
    <>
      <h2 className="text-base font-bold text-ink-strong">The price server isn't running</h2>
      <p className="mt-1 text-sm">{purpose} Open PowerShell in the PricePilot folder, type this and press Enter:</p>
      <code className="my-3 block w-fit rounded-control border border-line bg-canvas px-3 py-2 text-sm text-ink-strong">{SERVER_COMMAND}</code>
      <p className="text-sm">Leave that window open while you use PricePilot. {note}</p>
      <div className="mt-3">{action}</div>
      <p className="mt-3 text-xs text-ink-muted">
        Already running? Check that PRICEPILOT_EXTENSION_ID in the .env file is{' '}
        <span className="break-all font-semibold">{chrome.runtime.id}</span>, then restart it.
      </p>
    </>
  );
}
