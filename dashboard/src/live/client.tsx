import { createContext, useContext, type ReactNode } from 'react';
import { createLiveClient, type LiveClient } from '@pricepilot/shared';
import { DATA_MODE } from '../config';

const LiveClientContext = createContext<LiveClient | null>(null);
let shared: LiveClient | undefined;

/** Only needed to supply a stand-in, as tests do. Otherwise the real client is made on first use. */
export function LiveClientProvider({ client, children }: { client: LiveClient; children: ReactNode }) {
  return <LiveClientContext.Provider value={client}>{children}</LiveClientContext.Provider>;
}

/** The connection to the local server. Live mode only: demo mode must never contact it. */
export function useLiveClient(): LiveClient {
  const supplied = useContext(LiveClientContext);
  if (DATA_MODE !== 'live') throw new Error('Live prices are only available in live mode');
  return supplied ?? (shared ??= createLiveClient());
}
