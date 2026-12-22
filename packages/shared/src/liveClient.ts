import type { LiveClient, LiveProductView } from './live';
import type { ProductResult } from './productSource';
import type { DataMode } from './types';

/** Talks to the local server. Checks the shape of everything it receives. */
export function createLiveClient(_options: { baseUrl?: string; fetch?: typeof fetch } = {}): LiveClient {
  throw new Error('not built yet');
}

export type LoadedProduct = { mode: 'demo'; result: ProductResult } | { mode: 'live'; view: LiveProductView };

/** Product data in either mode. Demo never touches the server; live never falls back to demo. */
export async function loadProduct(_id: string, _mode: DataMode, _client: LiveClient): Promise<LoadedProduct> {
  throw new Error('not built yet');
}
