// @vitest-environment jsdom
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { act, cleanup } from '@testing-library/react';
import { createFakeLiveClient } from '../test/live';
import { SONY_ID, renderApp, saved, storeWith } from '../test/render';

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(cleanup);

it.each(['/', '/products', `/products/${SONY_ID}`, '/watchlist', '/alerts', '/history', '/settings'])(
  'demo mode never contacts the server or mentions it: %s',
  async (path) => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    const client = createFakeLiveClient();
    renderApp(path, { client, store: storeWith(saved(SONY_ID, { targetPrice: 100, alertActive: true })) });
    await act(async () => {});
    expect(client.calls).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toMatch(/npm\.cmd|read from shop|refresh prices/i);
    fetch.mockRestore();
  },
);
