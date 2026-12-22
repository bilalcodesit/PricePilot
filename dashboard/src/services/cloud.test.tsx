// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { STORAGE_KEYS } from '@pricepilot/shared';
import { AccountProvider, StoreProvider } from '@pricepilot/ui';
import { App } from '../App';
import { cloud } from './cloud';
import { SONY_ID, saved } from '../test/render';

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

// The real wiring rather than a fake. Skipped on a machine whose .env switches accounts on,
// because it would then talk to the network.
it.skipIf(!!import.meta.env.VITE_SUPABASE_URL)('works from this browser alone with no account settings', async () => {
  window.localStorage.setItem(`pricepilot:${STORAGE_KEYS.watchlist}`, JSON.stringify([saved(SONY_ID)]));
  render(
    <AccountProvider account={cloud.account}>
      <StoreProvider store={cloud.store}>
        <MemoryRouter initialEntries={['/watchlist']}>
          <App />
        </MemoryRouter>
      </StoreProvider>
    </AccountProvider>,
  );
  await screen.findByRole('link', { name: /sony/i });
  expect(screen.queryByRole('link', { name: /sign in/i })).toBeNull();
  await userEvent.setup().click(screen.getByRole('button', { name: /remove from watchlist/i }));
  expect(await screen.findByText('Your watchlist is empty')).toBeTruthy();
  await waitFor(() => expect(window.localStorage.getItem(`pricepilot:${STORAGE_KEYS.watchlist}`)).toBe('[]'));
});
