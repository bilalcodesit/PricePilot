// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSettings } from '../hooks/useSettings';
import { installFakeChrome } from '../testing/fakeChrome';
import { builtInDataMode } from './settings';

let fake: ReturnType<typeof installFakeChrome>;
beforeEach(() => {
  fake = installFakeChrome();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('data mode', () => {
  it.each([
    ['live', 'demo'],
    ['demo', 'live'],
  ])('is %s when built that way, even if an older version stored %s', (built, stored) => {
    vi.stubEnv('VITE_PRICEPILOT_MODE', built);
    fake.local.data.settings = { dataMode: stored };
    // On the first render, so live never flashes up as demo or the reverse.
    const seen: string[] = [];
    renderHook(() => seen.push(useSettings().dataMode));
    expect(new Set(seen)).toEqual(new Set([built]));
  });

  it.each([undefined, '', 'LIVE', 'real'])('falls back to demo when built with %s', (built) => {
    vi.stubEnv('VITE_PRICEPILOT_MODE', built);
    expect(builtInDataMode()).toBe('demo');
  });
});

describe('background worker', () => {
  /** Starts the real worker and returns what it does when installed and when Chrome starts. */
  async function startWorker() {
    const events: Record<string, (details: { reason: string }) => void> = {};
    const event = (name: string) => ({ addListener: (l: (details: { reason: string }) => void) => void (events[name] = l) });
    Object.assign(chrome, {
      runtime: { id: 'me', onInstalled: event('installed'), onStartup: event('startup'), onMessage: event('message') },
    });
    Object.assign(chrome.tabs, { onUpdated: event('updated'), onRemoved: event('removed') });
    vi.resetModules();
    await import('../background/index');
    return events;
  }

  it('stores no mode, and clears the old one without touching anything else', async () => {
    vi.stubEnv('VITE_PRICEPILOT_MODE', 'live');
    vi.spyOn(console, 'info').mockImplementation(() => {});
    Object.assign(fake.local.data, { settings: { dataMode: 'demo' }, watchlist: ['kept'] });
    const set = vi.spyOn(fake.local, 'set');
    const events = await startWorker();
    events.installed!({ reason: 'update' });
    events.startup!({ reason: 'startup' });
    await vi.waitFor(() => expect(fake.local.data).toEqual({ watchlist: ['kept'] }));
    expect(set).not.toHaveBeenCalled();
  });
});
