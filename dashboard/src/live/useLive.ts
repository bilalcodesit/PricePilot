import { useCallback, useEffect, useRef, useState } from 'react';
import { LiveError, type LiveClient, type LiveProductView, type LiveStatus } from '@pricepilot/shared';
import { useSave } from '../components/saving';
import { useLiveClient } from './client';

/** How often to ask our own server for news while it checks. The shops aren't asked any faster. */
export const POLL_MS = 3000;
/** How often to ask it on a page left open, so a price that has gone out of date stops being compared. */
const KEEP_CURRENT_MS = 10 * 60 * 1000;

export interface Live<T> {
  /** The last answer. Kept when a later request fails, so prices stay on screen. */
  data: T | null;
  /** Why the latest request failed. */
  error: LiveError | null;
  /** Ask the server again. Resolves to whether it answered. */
  reload: () => Promise<boolean>;
  /** Show something newer than the last answer, such as what a change returned. */
  set: (update: T | ((current: T | null) => T | null)) => void;
  /** Change something. Throws a LiveError, for a form to show next to its field. */
  send: <R>(action: (client: LiveClient) => Promise<R>) => Promise<R>;
  /** Like `send`, but shows a failure itself. Resolves to whether it worked. */
  run: (action: (client: LiveClient) => Promise<void>) => Promise<boolean>;
}

const asLiveError = (e: unknown) =>
  e instanceof LiveError ? e : new LiveError('server_error', 'Something went wrong. Please try again.');

/** Load from the local server, and keep asking while `isChecking`. `load` and `isChecking` must be stable. */
function useLive<T>(load: (client: LiveClient) => Promise<T>, isChecking: (data: T) => boolean): Live<T> {
  const client = useLiveClient();
  const save = useSave();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<LiveError | null>(null);
  const [hidden, setHidden] = useState(() => document.hidden);
  /** Counts answers, so checking carries on even when one is no different from the last. */
  const [answers, setAnswers] = useState(0);
  // Raised by every request and change, so a slow, older answer can't undo a newer one.
  const latest = useRef(0);

  const reload = useCallback(async () => {
    const turn = ++latest.current;
    try {
      const next = await load(client);
      if (turn !== latest.current) return true;
      setData(next);
      setAnswers((n) => n + 1);
      setError(null);
      return true;
    } catch (e) {
      if (turn === latest.current) setError(asLiveError(e));
      return false;
    }
  }, [client, load]);

  useEffect(() => {
    void reload();
    return () => {
      latest.current++;
    };
  }, [reload]);

  useEffect(() => {
    const update = () => {
      setHidden(document.hidden);
      // Prices go out of date while the tab is in the background, and only the server says so.
      if (!document.hidden) void reload();
    };
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, [reload]);

  useEffect(() => {
    if (hidden) return;
    const timer = setInterval(() => void reload(), KEEP_CURRENT_MS);
    return () => clearInterval(timer);
  }, [hidden, reload]);

  useEffect(() => {
    if (data === null || error || hidden || !isChecking(data)) return;
    const timer = setTimeout(() => void reload(), POLL_MS);
    return () => clearTimeout(timer);
  }, [data, answers, error, hidden, isChecking, reload]);

  const set = useCallback<Live<T>['set']>((update) => {
    latest.current++;
    setData((current) => (typeof update === 'function' ? (update as (c: T | null) => T | null)(current) : update));
  }, []);

  const send = useCallback<Live<T>['send']>(
    async (action) => {
      try {
        const result = await action(client);
        setError(null);
        return result;
      } catch (e) {
        const failure = asLiveError(e);
        // The page then explains how to start it.
        if (failure.code === 'not_running') setError(failure);
        throw failure;
      }
    },
    [client],
  );

  const run = useCallback<Live<T>['run']>(
    async (action) => {
      try {
        await send(action);
        return true;
      } catch (e) {
        if ((e as LiveError).code !== 'not_running') await save(() => Promise.reject(e as LiveError));
        return false;
      }
    },
    [send, save],
  );

  return { data, error, reload, set, send, run };
}

const anyChecking = (view: LiveProductView) => view.listings.some((l) => l.checking);
const anyProductChecking = (views: LiveProductView[]) => views.some(anyChecking);
const never = () => false;
const loadProducts = (client: LiveClient) => client.listProducts();
const loadStatus = (client: LiveClient) => client.status();

/** Every tracked product. */
export function useLiveProducts(): Live<LiveProductView[]> {
  return useLive(loadProducts, anyProductChecking);
}

/** One tracked product. Give the component a `key` of the id, so nothing carries over between products. */
export function useLiveProduct(id: string): Live<LiveProductView> {
  const load = useCallback((client: LiveClient) => client.getProduct(id), [id]);
  return useLive(load, anyChecking);
}

/** Which shops are being left alone, and until when. Loaded once: call `reload` for news. */
export function useLiveStatus(): Live<LiveStatus> {
  return useLive(loadStatus, never);
}
