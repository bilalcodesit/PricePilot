import {
  MAX_COMPARISON_HISTORY,
  MAX_WATCHLIST_ITEMS,
  type ComparisonRecord,
  type NotificationPrefs,
  type WatchlistItem,
} from '@pricepilot/shared';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  HISTORY_COLUMNS,
  PREFS_COLUMNS,
  WATCHLIST_COLUMNS,
  historyFromRows,
  historyRow,
  prefsFromRows,
  watchlistColumns,
  watchlistFromRows,
  watchlistRow,
  type WatchlistFields,
} from './rows';

export type RemoteErrorKind =
  /** Couldn't reach the account. The request may or may not have arrived. */
  | 'unreachable'
  | 'signed_out'
  | 'limit'
  /** Reached the account, which said no. Trying again won't help. */
  | 'refused';

/** `message` is plain English, ready to show. */
export class RemoteError extends Error {
  readonly kind: RemoteErrorKind;
  constructor(kind: RemoteErrorKind, message: string) {
    super(message);
    this.name = 'RemoteError';
    this.kind = kind;
  }
}

export const MESSAGES = {
  unreachable: "We can't reach your account right now. Check your connection and try again.",
  busy: "Your account isn't responding right now. Try again in a minute.",
  signedOut: "You've been signed out. Sign in again to carry on.",
  limit: `You can save up to ${MAX_WATCHLIST_ITEMS} products.`,
  refused: "That couldn't be saved to your account.",
  noAccountPage: 'PricePilot has no way to create an account or reset a password at the moment.',
};

/** One person's data in the account. Every method throws a RemoteError on failure. */
export interface Remote {
  loadWatchlist(): Promise<WatchlistItem[]>;
  addItems(items: WatchlistItem[]): Promise<void>;
  /** Leaves anything already in the account as it is. */
  addMissingItems(items: WatchlistItem[]): Promise<void>;
  /** False if the product is no longer saved. */
  patchItem(productId: string, fields: Partial<WatchlistFields>): Promise<boolean>;
  removeItems(productIds: string[]): Promise<void>;

  loadHistory(): Promise<ComparisonRecord[]>;
  recordViews(records: ComparisonRecord[]): Promise<void>;
  addMissingViews(records: ComparisonRecord[]): Promise<void>;
  removeViews(productIds: string[]): Promise<void>;
  clearHistory(): Promise<void>;

  /** Null if none have been saved. */
  loadPrefs(): Promise<NotificationPrefs | null>;
  savePrefs(prefs: Partial<NotificationPrefs>): Promise<void>;
  addMissingPrefs(prefs: NotificationPrefs): Promise<void>;
}

interface Response {
  data: unknown;
  error: { message?: string; code?: string } | null;
  status: number;
}

export function toRemoteError({ error, status }: Response): RemoteError {
  const code = error?.code ?? '';
  if (status === 0) return new RemoteError('unreachable', MESSAGES.unreachable);
  if (status >= 500 || status === 429 || status === 408) return new RemoteError('unreachable', MESSAGES.busy);
  // 23503: the account these rows belong to has been deleted.
  if (status === 401 || code === '23503' || error?.message?.includes('not_signed_in')) {
    return new RemoteError('signed_out', MESSAGES.signedOut);
  }
  if (error?.message?.includes('watchlist_limit')) return new RemoteError('limit', MESSAGES.limit);
  // For whoever is setting PricePilot up. The code only: messages can quote the shopper's data.
  console.error(`PricePilot: the database refused a request (HTTP ${status}, code ${code || 'none'}).`);
  return new RemoteError('refused', MESSAGES.refused);
}

const SESSION_WAIT_MS = 10_000;

/** Product ids are at most 100 characters, so this many always fit in a web address. */
const IDS_PER_REQUEST = 40;

/**
 * The current session's token, but only if it belongs to `userId`. Every request
 * carries this explicitly, so if someone else signs in halfway through, one
 * person's change can never be written to the other's account.
 */
export async function tokenFor(client: SupabaseClient, userId: string): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Offline with an expired session, the library retries for up to 30 seconds.
  const tooLong = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new RemoteError('unreachable', MESSAGES.unreachable)), SESSION_WAIT_MS);
  });
  try {
    const { data, error } = await Promise.race([client.auth.getSession(), tooLong]);
    if (data.session) {
      if (data.session.user?.id === userId) return data.session.access_token;
      throw new RemoteError('signed_out', MESSAGES.signedOut);
    }
    throw error?.name === 'AuthRetryableFetchError'
      ? new RemoteError('unreachable', MESSAGES.unreachable)
      : new RemoteError('signed_out', MESSAGES.signedOut);
  } finally {
    clearTimeout(timer);
  }
}

export function createSupabaseRemote(client: SupabaseClient, userId: string): Remote {
  /** Run one request as this person, and throw if it failed. */
  async function run<B extends PromiseLike<unknown> & { setHeader(name: string, value: string): unknown }>(
    build: () => B,
  ): Promise<unknown> {
    const token = await tokenFor(client, userId);
    const request = build();
    request.setHeader('Authorization', `Bearer ${token}`);
    const response = (await request) as Response;
    if (response.error) throw toRemoteError(response);
    return response.data;
  }

  const watchlist = () => client.from('watchlist_items');
  const history = () => client.from('comparison_history');
  const prefs = () => client.from('notification_preferences');
  // user_id is never sent: the database fills in the signed-in person.
  const PER_PRODUCT = { onConflict: 'user_id,product_id' };

  async function removeIn(table: typeof watchlist | typeof history, productIds: string[]) {
    for (let i = 0; i < productIds.length; i += IDS_PER_REQUEST) {
      const ids = productIds.slice(i, i + IDS_PER_REQUEST);
      await run(() => table().delete().eq('user_id', userId).in('product_id', ids));
    }
  }

  return {
    async loadWatchlist() {
      const data = await run(() =>
        watchlist()
          .select(WATCHLIST_COLUMNS)
          .eq('user_id', userId)
          .order('added_at', { ascending: false })
          .limit(MAX_WATCHLIST_ITEMS),
      );
      return watchlistFromRows(data);
    },
    async addItems(items) {
      // Without a target there's nothing to say about alerts. Leaving those
      // columns out means re-saving a product that another device already saved
      // doesn't wipe the alert set there.
      const plain = items.filter((i) => i.targetPrice === null);
      const withTarget = items.filter((i) => i.targetPrice !== null);
      if (plain.length) {
        const rows = plain.map(({ productId, addedAt, detected }) => ({
          product_id: productId,
          ...watchlistColumns({ addedAt, detected }),
        }));
        await run(() => watchlist().upsert(rows, PER_PRODUCT));
      }
      if (withTarget.length) await run(() => watchlist().upsert(withTarget.map(watchlistRow), PER_PRODUCT));
    },
    async addMissingItems(items) {
      await run(() => watchlist().upsert(items.map(watchlistRow), { ...PER_PRODUCT, ignoreDuplicates: true }));
    },
    async patchItem(productId, fields) {
      const data = await run(() =>
        watchlist()
          .update(watchlistColumns(fields))
          .eq('user_id', userId)
          .eq('product_id', productId)
          .select('product_id'),
      );
      return Array.isArray(data) && data.length > 0;
    },
    removeItems: (ids) => removeIn(watchlist, ids),

    async loadHistory() {
      const data = await run(() =>
        history()
          .select(HISTORY_COLUMNS)
          .eq('user_id', userId)
          .order('viewed_at', { ascending: false })
          .limit(MAX_COMPARISON_HISTORY),
      );
      return historyFromRows(data);
    },
    async recordViews(records) {
      await run(() => history().upsert(records.map(historyRow), PER_PRODUCT));
    },
    async addMissingViews(records) {
      await run(() => history().upsert(records.map(historyRow), { ...PER_PRODUCT, ignoreDuplicates: true }));
    },
    removeViews: (ids) => removeIn(history, ids),
    async clearHistory() {
      await run(() => history().delete().eq('user_id', userId));
    },

    async loadPrefs() {
      return prefsFromRows(await run(() => prefs().select(PREFS_COLUMNS).eq('user_id', userId).limit(1)));
    },
    async savePrefs(changed) {
      await run(() => prefs().upsert(changed, { onConflict: 'user_id' }));
    },
    async addMissingPrefs(all) {
      await run(() => prefs().upsert(all, { onConflict: 'user_id', ignoreDuplicates: true }));
    },
  };
}
