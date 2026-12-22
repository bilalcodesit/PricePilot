// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { SIGNED_IN, renderApp } from '../test/render';

afterEach(cleanup);

const heading = () => screen.getByRole('heading', { level: 1 });
const address = () => screen.getByTestId('address').textContent;
const click = (name: string | RegExp) => screen.getByRole('button', { name });
const main = () => within(screen.getByRole('main'));
const RECOVERING = { ...SIGNED_IN, recovering: true } as const;
const methods = (calls: unknown[][]) => calls.map((c) => c[0]);

/** A promise the test settles, to look at the page while a request is under way. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe('Account page: states', () => {
  it('says accounts are not switched on, with nothing to sign in to', () => {
    renderApp('/account', { state: { status: 'unavailable' } });
    expect(screen.getByText(/accounts aren't switched on/i)).toBeTruthy();
    expect(screen.queryByLabelText('Email')).toBeNull();
    expect(screen.queryByRole('link', { name: /sign in/i })).toBeNull();
  });

  it('waits rather than flashing the sign-in form', () => {
    const { account } = renderApp('/account', { state: { status: 'loading' } });
    expect(screen.getByRole('status', { name: /checking whether/i })).toBeTruthy();
    expect(screen.queryByLabelText('Email')).toBeNull();
    act(() => account.set(SIGNED_IN));
    expect(main().getByText('sam@example.com')).toBeTruthy();
  });
});

describe('Account page: signing in', () => {
  it('signs in, moves focus to the new heading and shows the address in the header', async () => {
    const { user } = renderApp('/account');
    await user.type(screen.getByLabelText('Email'), 'sam@example.com');
    await user.type(screen.getByLabelText('Password'), 'correct-password');
    await user.click(click('Sign in'));
    await waitFor(() => expect(heading().textContent).toBe('Your account'));
    expect(document.activeElement).toBe(heading());
    expect(screen.getByRole('link', { name: /your account: sam@example\.com/i })).toBeTruthy();
  });

  it('shows why sign-in failed and keeps the email', async () => {
    const { user } = renderApp('/account');
    await user.type(screen.getByLabelText('Email'), 'sam@example.com');
    await user.type(screen.getByLabelText('Password'), 'wrong-password');
    await user.click(click('Sign in'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/don't match/);
    expect(screen.getByLabelText<HTMLInputElement>('Email').value).toBe('sam@example.com');
  });
});

describe('Account page: creating an account', () => {
  async function open() {
    const app = renderApp('/account');
    await app.user.click(click('Create an account'));
    return app;
  }

  it('explains what moves into the account and marks the boxes for password managers', async () => {
    await open();
    expect(document.activeElement).toBe(heading());
    expect(screen.getByText(/saved in this browser will move into it/i)).toBeTruthy();
    expect(screen.getByLabelText('Email').getAttribute('autocomplete')).toBe('username');
    expect(screen.getByLabelText('Password').getAttribute('autocomplete')).toBe('new-password');
    expect(screen.getByLabelText('Type it again').getAttribute('autocomplete')).toBe('new-password');
  });

  it.each([
    ['nope', 'long-enough-1', 'long-enough-1', 'Email', /enter your email address/i],
    ['sam@example.com', 'ninechars', 'ninechars', 'Password', /at least 10 characters/i],
    ['sam@example.com', 'long-enough-1', 'long-enough-2', 'Type it again', /don't match/i],
  ])('refuses %s / %s / %s and moves to the box at fault', async (email, password, confirm, label, message) => {
    const { account, user } = await open();
    await user.type(screen.getByLabelText('Email'), email);
    await user.type(screen.getByLabelText('Password'), password);
    await user.type(screen.getByLabelText('Type it again'), confirm);
    await user.click(click('Create account'));
    const input = screen.getByLabelText(label);
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(input.getAttribute('aria-describedby')!)!.textContent).toMatch(message);
    expect(account.calls).toEqual([]);
  });

  async function fillIn(user: Awaited<ReturnType<typeof open>>['user']) {
    await user.type(screen.getByLabelText('Email'), ' sam@example.com ');
    await user.type(screen.getByLabelText('Password'), 'long-enough-1');
    await user.type(screen.getByLabelText('Type it again'), 'long-enough-1');
    await user.click(click('Create account'));
  }

  it('sends them to their email, in this same browser', async () => {
    const { account, user } = await open();
    await fillIn(user);
    await waitFor(() => expect(heading().textContent).toBe('Check your email'));
    expect(account.calls).toEqual([['signUp', 'sam@example.com', 'long-enough-1']]);
    expect(screen.getByText('sam@example.com').parentElement!.textContent).toMatch(/this same browser/);
  });

  it('shows a failure and keeps what was typed', async () => {
    const { account, user } = await open();
    account.signUp = async () => ({ ok: false, message: "We couldn't reach PricePilot." });
    await fillIn(user);
    expect((await screen.findByRole('alert')).textContent).toBe("We couldn't reach PricePilot.");
    expect(screen.getByLabelText<HTMLInputElement>('Email').value).toContain('sam@example.com');
    expect(heading().textContent).toBe('Create an account');
  });

  it("can't be sent twice while busy", async () => {
    const { account, user } = await open();
    const reply = deferred<{ ok: true; needsEmailConfirmation: boolean }>();
    account.signUp = () => reply.promise;
    await fillIn(user);
    expect((click(/creating your account/i) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => reply.resolve({ ok: true, needsEmailConfirmation: true }));
    expect(heading().textContent).toBe('Check your email');
  });
});

describe('Account page: forgotten password and emailed links', () => {
  it('sends a reset link without saying whether the account exists', async () => {
    const { account, user } = renderApp('/account');
    await user.click(click(/forgotten your password/i));
    await user.type(screen.getByLabelText('Email'), 'sam@example.com');
    await user.click(click('Send the link'));
    expect(await screen.findByText(/has an account, we've emailed it a link/i)).toBeTruthy();
    expect(account.calls).toEqual([['requestPasswordReset', 'sam@example.com']]);
  });

  it('shows a failed request and keeps the address', async () => {
    const { account, user } = renderApp('/account');
    account.requestPasswordReset = async () => ({ ok: false, message: 'Too many tries. Wait a minute.' });
    await user.click(click(/forgotten your password/i));
    await user.type(screen.getByLabelText('Email'), 'sam@example.com');
    await user.click(click('Send the link'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/too many tries/i);
    expect(screen.getByLabelText<HTMLInputElement>('Email').value).toBe('sam@example.com');
  });

  it('explains a reset link that failed, offers a new one, and tidies the address', async () => {
    renderApp('/account?reset=1#error=access_denied&error_code=otp_expired');
    expect(screen.getByText("That link didn't work")).toBeTruthy();
    expect(click('Send the link')).toBeTruthy();
    await waitFor(() => expect(address()).toBe('/account'));
    expect(screen.getByText("That link didn't work")).toBeTruthy();
  });

  it('treats a reset link that quietly did not sign them in as failed', () => {
    const { account } = renderApp('/account?reset=1', { state: { status: 'loading' } });
    expect(screen.queryByText("That link didn't work")).toBeNull();
    act(() => account.set({ status: 'signed_out' }));
    expect(screen.getByText("That link didn't work")).toBeTruthy();
  });

  it.each(['/account?error=access_denied', '/account#error_code=otp_expired', '/account?code=abc'])(
    'explains a confirmation link that failed: %s',
    async (path) => {
      const { user } = renderApp(path);
      expect(screen.getByText("That link didn't sign you in")).toBeTruthy();
      await user.click(click('Create an account'));
      await user.click(click('Sign in'));
      expect(screen.queryByText("That link didn't sign you in")).toBeNull();
    },
  );

  it('never shows text from the address', () => {
    renderApp('/account?error=x&error_description=Call+this+number');
    expect(screen.queryByText(/call this number/i)).toBeNull();
  });

  it('says nothing about links on an ordinary visit or after one that worked', () => {
    const { account } = renderApp('/account?code=abc', { state: { status: 'loading' } });
    act(() => account.set(SIGNED_IN));
    act(() => account.set({ status: 'signed_out' }));
    expect(screen.queryByText(/that link didn't/i)).toBeNull();
  });
});

describe('Account page: choosing a new password after a reset', () => {
  it('asks for it before anything else, then shows the account', async () => {
    const { account, user } = renderApp('/account?reset=1', { state: RECOVERING });
    expect(heading().textContent).toBe('Choose a new password');
    expect(screen.queryByRole('button', { name: /delete account/i })).toBeNull();
    await user.type(screen.getByLabelText('New password'), 'brand-new-password');
    await user.type(screen.getByLabelText('Type it again'), 'brand-new-password');
    await user.click(click('Save new password'));
    expect(await screen.findByText(/your new password is saved/i)).toBeTruthy();
    expect(account.calls).toContainEqual(['updatePassword', 'brand-new-password']);
    expect(heading().textContent).toBe('Your account');
    expect(address()).toBe('/account');
  });

  it('stays put when saving fails', async () => {
    const { account, user } = renderApp('/account', { state: RECOVERING });
    account.updatePassword = async () => ({ ok: false, message: 'Choose a password you haven\'t used before.' });
    await user.type(screen.getByLabelText('New password'), 'brand-new-password');
    await user.type(screen.getByLabelText('Type it again'), 'brand-new-password');
    await user.click(click('Save new password'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/haven't used before/);
    expect(heading().textContent).toBe('Choose a new password');
  });
});

describe('Account page: signed in', () => {
  it('signs out and says so, until the next sign-in', async () => {
    const { user, account } = renderApp('/account', { state: SIGNED_IN });
    await user.click(click('Sign out'));
    expect(await screen.findByText(/you've signed out/i)).toBeTruthy();
    expect(heading().textContent).toBe('Sign in');
    act(() => account.set(SIGNED_IN));
    expect(screen.queryByText(/you've signed out/i)).toBeNull();
  });

  it('shows a failed sign-out', async () => {
    const { user, account } = renderApp('/account', { state: SIGNED_IN });
    account.signOut = async () => ({ ok: false, message: 'Some changes are not saved yet.' });
    await user.click(click('Sign out'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/not saved yet/);
    expect(heading().textContent).toBe('Your account');
  });

  it('changes the password', async () => {
    const { user, account } = renderApp('/account', { state: SIGNED_IN });
    await user.click(click('Change password'));
    expect(document.activeElement).toBe(screen.getByLabelText('New password'));
    await user.keyboard('another-password');
    await user.type(screen.getByLabelText('Type it again'), 'another-password');
    await user.click(click('Save new password'));
    expect(await screen.findByText('Your new password is saved.')).toBeTruthy();
    expect(account.calls).toEqual([['updatePassword', 'another-password']]);
    expect(document.activeElement).toBe(heading());
  });

  it('returns focus to the button when a form is cancelled', async () => {
    const { user } = renderApp('/account', { state: SIGNED_IN });
    await user.click(click('Change password'));
    await user.click(click('Cancel'));
    expect(document.activeElement).toBe(click('Change password'));
  });

  it("deletes the account only once its email has been typed", async () => {
    const { user, account } = renderApp('/account', { state: SIGNED_IN });
    await user.click(click('Delete account'));
    await user.click(click(/delete my account/i));
    await user.type(screen.getByLabelText(/to confirm/i), 'someone@example.com');
    await user.click(click(/delete my account/i));
    expect(screen.getByText(/isn't this account's email/i)).toBeTruthy();
    expect(methods(account.calls)).not.toContain('deleteAccount');

    await user.clear(screen.getByLabelText(/to confirm/i));
    await user.type(screen.getByLabelText(/to confirm/i), 'Sam@Example.com');
    await user.click(click(/delete my account/i));
    expect(await screen.findByText(/has been deleted/i)).toBeTruthy();
    expect(methods(account.calls)).toContain('deleteAccount');
    expect(heading().textContent).toBe('Sign in');
  });

  it('shows a failed deletion and stays signed in', async () => {
    const { user, account } = renderApp('/account', { state: SIGNED_IN });
    account.deleteAccount = async () => ({ ok: false, message: "We couldn't delete your account." });
    await user.click(click('Delete account'));
    await user.type(screen.getByLabelText(/to confirm/i), 'sam@example.com');
    await user.click(click(/delete my account/i));
    expect((await screen.findByRole('alert')).textContent).toMatch(/couldn't delete/);
    expect(main().queryByText(/has been deleted/)).toBeNull();
  });
});
