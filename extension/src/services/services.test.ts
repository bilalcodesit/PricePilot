import { beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeChrome, kettle } from '../testing/fakeChrome';
import { shouldRefresh } from './sightings';

describe('shouldRefresh', () => {
  const at = (time: string, over = {}) => kettle({ observedAt: `2026-12-22T${time}:00.000Z`, ...over });
  it('ignores a sighting that differs only by a few minutes', () => expect(shouldRefresh(at('10:00'), at('10:59'))).toBe(false));
  it('re-saves an unchanged price after an hour', () => expect(shouldRefresh(at('10:00'), at('11:00'))).toBe(true));
  it('saves a changed price or stock straight away', () => {
    expect(shouldRefresh(at('10:00'), at('10:01', { price: { amount: 5999, currency: 'GBP' } }))).toBe(true);
    expect(shouldRefresh(at('10:00'), at('10:01', { availability: 'out_of_stock' }))).toBe(true);
  });
  it('never replaces a newer sighting with an older one', () =>
    expect(shouldRefresh(at('10:00'), at('09:00', { price: { amount: 5999, currency: 'GBP' } }))).toBe(false));
});

describe('session storage', () => {
  beforeEach(() => vi.resetModules());

  it('locks storage before writing the first token', async () => {
    const { local } = installFakeChrome();
    const calls: string[] = [];
    vi.spyOn(local, 'setAccessLevel').mockImplementation(async ({ accessLevel }) => void calls.push(accessLevel));
    vi.spyOn(local, 'set').mockImplementation(async () => void calls.push('set'));
    const { chromeSessionStorage } = await import('./sessionStorage');
    await chromeSessionStorage.setItem('token', 'abc');
    await chromeSessionStorage.setItem('token', 'def');
    expect(calls).toEqual(['TRUSTED_CONTEXTS', 'set', 'set']);
  });

  it('stores, reads and removes a value, even if Chrome refuses the lock', async () => {
    const { local } = installFakeChrome();
    vi.spyOn(local, 'setAccessLevel').mockRejectedValue(new Error('unsupported'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { chromeSessionStorage } = await import('./sessionStorage');
    await chromeSessionStorage.setItem('token', 'abc');
    expect(await chromeSessionStorage.getItem('token')).toBe('abc');
    await chromeSessionStorage.removeItem('token');
    expect(await chromeSessionStorage.getItem('token')).toBeNull();
    expect(warn).toHaveBeenCalledOnce();
  });
});
