import { useCallback, useEffect, useRef, useState } from 'react';
import { LiveError, type LiveClient, type LiveProductView } from '@pricepilot/shared';
import { messageOf } from '../services/errors';

/** Shops are asked at most once every 10 seconds, so asking our own server more often gains nothing. */
export const POLL_MS = 3000;
/** A panel left open looks again this often, so a price that has gone out of date stops being compared. */
const KEEP_CURRENT_MS = 10 * 60 * 1000;

interface State {
  /** Null until the first answer. */
  products: LiveProductView[] | null;
  /** The server didn't answer at all. */
  notRunning: boolean;
  error: string | null;
}

const isVisible = () => document.visibilityState !== 'hidden';
const put = (list: LiveProductView[], view: LiveProductView) =>
  list.some((p) => p.id === view.id) ? list.map((p) => (p.id === view.id ? view : p)) : [...list, view];

/**
 * Products the local server is tracking. Asks again only while `watching(products)`
 * has a check under way, and never while the panel is hidden.
 */
export function useTrackedProducts(client: LiveClient, watching: (products: LiveProductView[]) => LiveProductView | null) {
  const [state, setState] = useState<State>({ products: null, notRunning: false, error: null });
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState(isVisible);
  const latest = useRef(0);
  const mounted = useRef(true);

  /** Runs one request. An answer overtaken by a newer request, or by closing the panel, is ignored. */
  const run = useCallback(async (ask: () => Promise<(old: LiveProductView[]) => LiveProductView[]>, pressed = false) => {
    const request = ++latest.current;
    /** What the shopper pressed always counts, and anything asked before it finished is out of date. */
    const counts = () => {
      if (!mounted.current) return false;
      if (pressed) latest.current++;
      return pressed || request === latest.current;
    };
    try {
      const change = await ask();
      if (counts()) setState((s) => ({ products: change(s.products ?? []), notRunning: false, error: null }));
    } catch (e) {
      if (!counts()) return;
      const notRunning = e instanceof LiveError && e.code === 'not_running';
      setState((s) => ({
        products: s.products,
        notRunning,
        error: notRunning ? null : messageOf(e, "PricePilot's local server had a problem. Please try again."),
      }));
    }
  }, []);

  const load = useCallback(() => run(async () => {
    const products = await client.listProducts();
    return () => products;
  }), [client, run]);

  /** For something the shopper pressed. */
  const act = useCallback(async (ask: () => Promise<LiveProductView>) => {
    setBusy(true);
    await run(async () => {
      try {
        const view = await ask();
        return (old) => put(old, view);
      } catch (e) {
        // Added in another window since we last looked: show it rather than complain.
        if (!(e instanceof LiveError && e.code === 'already_added')) throw e;
        const products = await client.listProducts();
        return () => products;
      }
    }, true);
    setBusy(false);
  }, [client, run]);

  useEffect(() => {
    mounted.current = true;
    const onChange = () => setVisible(isVisible());
    document.addEventListener('visibilitychange', onChange);
    return () => {
      document.removeEventListener('visibilitychange', onChange);
      mounted.current = false;
      latest.current++;
    };
  }, []);

  // On opening, and on coming back: shops may have been added in another window meanwhile.
  useEffect(() => {
    if (!visible) return;
    void load();
    const timer = setInterval(() => void load(), KEEP_CURRENT_MS);
    return () => clearInterval(timer);
  }, [visible, load]);

  // A new state follows every answer, which is what sets up the next question.
  // After a failure it waits for the shopper to try again.
  const watched = state.products && watching(state.products);
  const pollId = visible && !busy && !state.notRunning && !state.error && watched?.listings.some((l) => l.checking) ? watched.id : null;
  useEffect(() => {
    if (!pollId) return;
    const timer = setTimeout(() => void run(async () => {
      const view = await client.getProduct(pollId);
      return (old) => put(old, view);
    }), POLL_MS);
    return () => clearTimeout(timer);
  }, [pollId, state, client, run]);

  return { ...state, busy, load, act };
}
