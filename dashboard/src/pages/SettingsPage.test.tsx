// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { STORAGE_KEYS } from '@pricepilot/shared';
import { localStore } from '../services/localStore';
import { SIGNED_IN, SONY_ID, renderApp, saved } from '../test/render';

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('Settings', () => {
  it('does not mention accounts when they are switched off', () => {
    renderApp('/settings', { state: { status: 'unavailable' } });
    expect(screen.queryByText(/account|sign in/i)).toBeNull();
    expect(screen.getByRole('button', { name: /clear local data/i })).toBeTruthy();
    expect(document.querySelector('a[href="/account"]')).toBeNull();
  });

  it('links to sign in when signed out', () => {
    renderApp('/settings');
    expect(screen.getByText('Not signed in')).toBeTruthy();
    expect(document.querySelectorAll('a[href="/account"]')).toHaveLength(2); // header and summary
  });

  it('clears this browser when signed out', async () => {
    await localStore.set(STORAGE_KEYS.watchlist, [saved(SONY_ID)]);
    window.localStorage.setItem('someone-elses', 'kept');
    const { user } = renderApp('/settings', { store: localStore });
    await user.click(screen.getByRole('button', { name: /clear local data/i }));
    await user.click(screen.getByRole('button', { name: /yes, remove/i }));
    expect(await localStore.get(STORAGE_KEYS.watchlist)).toBeUndefined();
    expect(window.localStorage.getItem('someone-elses')).toBe('kept');
  });

  it.each([SIGNED_IN, { status: 'loading' } as const])("can't wipe the sign-in when $status", (state) => {
    renderApp('/settings', { state });
    expect(screen.queryByRole('button', { name: /clear local data/i })).toBeNull();
  });

  it('explains how to remove data when signed in', () => {
    renderApp('/settings', { state: SIGNED_IN });
    expect(screen.getByText(/from this browser only, sign out/i)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Manage account' }).getAttribute('href')).toBe('/account');
  });
});
