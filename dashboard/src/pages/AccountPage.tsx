import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { MIN_PASSWORD_LENGTH, type AccountUser } from '@pricepilot/cloud';
import { Button, Card, CardBody, CardHeader, Input, Notice, SignInForm, Spinner, useAccount } from '@pricepilot/ui';
import { PageBody, PageHeader } from '../components/Layout';

/** bcrypt, which stores the password, ignores anything longer. */
const MAX_PASSWORD_LENGTH = 72;
const looksLikeEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

type SignedOutView = 'sign_in' | 'create' | 'check_email' | 'forgot' | 'reset_sent';

const TITLES: Record<SignedOutView, string> = {
  sign_in: 'Sign in',
  create: 'Create an account',
  check_email: 'Check your email',
  forgot: 'Forgotten password',
  reset_sent: 'Check your email',
};

/** Which emailed link, if any, brought someone here. Whether it worked shows in the account's state. */
type EmailLink = 'none' | 'reset' | 'confirm';

export function emailLinkFrom({ search, hash }: { search: string; hash: string }): EmailLink {
  const query = new URLSearchParams(search);
  const fragment = new URLSearchParams(hash.replace(/^#/, ''));
  if (query.get('reset') === '1') return 'reset';
  const fromEmail = ['error', 'error_code', 'error_description', 'code'].some((k) => query.has(k) || fragment.has(k));
  return fromEmail ? 'confirm' : 'none';
}

function TextButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="text-sm font-medium text-ink-strong underline underline-offset-2">
      {children}
    </button>
  );
}

export function AccountPage() {
  const { state } = useAccount();
  const location = useLocation();
  const navigate = useNavigate();
  // Read once: the address is tidied up as soon as the link has been dealt with.
  const [link, setLink] = useState(() => emailLinkFrom(location));
  const [view, setView] = useState<SignedOutView>(link === 'reset' ? 'forgot' : 'sign_in');
  const [sentTo, setSentTo] = useState('');
  const [done, setDone] = useState<string | null>(null);

  const recovering = state.status === 'signed_in' && state.recovering;
  const title =
    state.status === 'signed_out' ? TITLES[view] : recovering ? 'Choose a new password' : 'Your account';

  // The content under the heading was swapped: take keyboard and screen reader users to the top of it.
  const heading = useRef<HTMLHeadingElement>(null);
  const lastScreen = useRef<string | null>(null);
  useEffect(() => {
    if (state.status === 'loading') return;
    const screen = `${state.status}:${title}:${view}`;
    if (lastScreen.current !== null && lastScreen.current !== screen) heading.current?.focus();
    lastScreen.current = screen;
  }, [state.status, title, view]);
  // The message sits right under the heading, and the button that caused it has gone.
  useEffect(() => {
    if (done) heading.current?.focus();
  }, [done]);

  // Otherwise reloading or signing out later would say again that the link failed.
  const linkFinished = state.status === 'signed_out' || (state.status === 'signed_in' && !recovering);
  useEffect(() => {
    if (linkFinished && (location.search || location.hash)) navigate('/account', { replace: true });
  }, [linkFinished, location.search, location.hash, navigate]);

  // Signed in, so the link worked and any earlier message is out of date.
  useEffect(() => {
    if (state.status !== 'signed_in') return;
    setLink('none');
    setView('sign_in');
    setDone(null);
  }, [state.status]);

  function show(next: SignedOutView) {
    setDone(null);
    setLink('none');
    setView(next);
  }

  return (
    <>
      <PageHeader title={title} titleRef={heading} />
      <PageBody>
        {/* Narrower than the page, but starting at the same left edge as the heading. */}
        <div className="max-w-lg space-y-4">
          {done && <Notice tone="success">{done}</Notice>}
          {state.status === 'loading' && <Spinner label="Checking whether you're signed in" />}
          {state.status === 'unavailable' && (
            <Card>
              <CardBody>
                <p className="text-sm text-ink">
                  Accounts aren't switched on. Everything you save is kept in this browser.
                </p>
              </CardBody>
            </Card>
          )}
          {state.status === 'signed_out' && (
            <SignedOut
              view={view}
              link={link}
              sentTo={sentTo}
              show={show}
              onSent={(next, email) => {
                setSentTo(email);
                show(next);
              }}
            />
          )}
          {state.status === 'signed_in' &&
            (state.recovering ? (
              <Recovering user={state.user} onDone={setDone} />
            ) : (
              <SignedIn user={state.user} onDone={setDone} />
            ))}
        </div>
      </PageBody>
    </>
  );
}

function SignedOut({
  view,
  link,
  sentTo,
  show,
  onSent,
}: {
  view: SignedOutView;
  link: EmailLink;
  sentTo: string;
  show: (view: SignedOutView) => void;
  onSent: (view: SignedOutView, email: string) => void;
}) {
  const backToSignIn = <TextButton onClick={() => show('sign_in')}>Back to sign in</TextButton>;

  if (view === 'create') {
    return (
      <Card>
        <CardBody>
          <CreateAccountForm onSent={(email) => onSent('check_email', email)} />
          <p className="mt-4 text-sm">
            Already have an account? <TextButton onClick={() => show('sign_in')}>Sign in</TextButton>
          </p>
        </CardBody>
      </Card>
    );
  }

  if (view === 'forgot') {
    return (
      <>
        {link === 'reset' && (
          <Notice tone="warning" title="That link didn't work">
            Reset links can only be used once, stop working after a while, and must be opened in the browser you asked
            from. Send yourself a new one below.
          </Notice>
        )}
        <Card>
          <CardBody>
            <ForgottenPasswordForm onSent={(email) => onSent('reset_sent', email)} />
            <p className="mt-4">{backToSignIn}</p>
          </CardBody>
        </Card>
      </>
    );
  }

  if (view === 'check_email') {
    return (
      <Card>
        <CardBody className="space-y-3 text-sm">
          <p className="text-[15px] text-ink-strong">
            We've emailed a link to <strong className="break-words">{sentTo}</strong>. Open it in this same browser to finish
            creating your account.
          </p>
          <p>
            Nothing there after a few minutes? Check your junk folder. If this address already has an
            account, we won't send a link: sign in or reset your password instead.
          </p>
          <p className="flex flex-wrap gap-x-5 gap-y-2">
            {backToSignIn}
            <TextButton onClick={() => show('forgot')}>Forgotten your password?</TextButton>
          </p>
        </CardBody>
      </Card>
    );
  }

  if (view === 'reset_sent') {
    return (
      <Card>
        <CardBody className="space-y-3 text-sm">
          <p className="text-[15px] text-ink-strong">
            If <strong className="break-words">{sentTo}</strong> has an account, we've emailed it a link. Open it in this same
            browser to choose a new password.
          </p>
          <p>Nothing there after a few minutes? Check your junk folder and that the address is right.</p>
          <p className="flex flex-wrap gap-x-5 gap-y-2">
            {backToSignIn}
            <TextButton onClick={() => show('forgot')}>Try again</TextButton>
          </p>
        </CardBody>
      </Card>
    );
  }

  return (
    <>
      {link === 'confirm' && (
        <Notice tone="warning" title="That link didn't sign you in">
          Your email address may already be confirmed, so try signing in. If that doesn't work, create the account again
          and we'll send you a new link.
        </Notice>
      )}
      <Card>
        <CardBody>
          <SignInForm>
            <p className="text-sm text-ink-muted">What's saved in this browser will move into your account.</p>
            <p className="flex flex-wrap gap-x-5 gap-y-2 pt-1">
              <TextButton onClick={() => show('create')}>Create an account</TextButton>
              <TextButton onClick={() => show('forgot')}>Forgotten your password?</TextButton>
            </p>
          </SignInForm>
        </CardBody>
      </Card>
    </>
  );
}

function ForgottenPasswordForm({ onSent }: { onSent: (email: string) => void }) {
  const { account } = useAccount();
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const address = email.trim();
    if (!looksLikeEmail(address)) {
      setEmailError('Enter your email address, e.g. name@example.com');
      input.current?.focus();
      return;
    }
    setEmailError(null);
    setBusy(true);
    const r = await account.requestPasswordReset(address);
    setBusy(false);
    if (r.ok) onSent(address);
    else setError(r.message);
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-3">
      {error && <Notice tone="danger">{error}</Notice>}
      <p className="text-sm">We'll email you a link to choose a new one.</p>
      <Input
        ref={input}
        name="email"
        type="email"
        label="Email"
        autoComplete="username"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        error={emailError}
        maxLength={254}
      />
      <Button type="submit" fullWidth disabled={busy}>
        {busy ? 'Sending…' : 'Send the link'}
      </Button>
    </form>
  );
}

/**
 * New password, typed twice. `check` returns the password when both are fine,
 * or shows what's wrong, moves to that box, and returns null.
 */
function useNewPassword() {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<{ password?: string; confirm?: string }>({});
  const passwordInput = useRef<HTMLInputElement>(null);
  const confirmInput = useRef<HTMLInputElement>(null);

  function check(): string | null {
    if (password.length < MIN_PASSWORD_LENGTH) {
      setErrors({ password: `Use at least ${MIN_PASSWORD_LENGTH} characters.` });
      passwordInput.current?.focus();
      return null;
    }
    if (confirm !== password) {
      setErrors({ confirm: "The two passwords don't match." });
      confirmInput.current?.focus();
      return null;
    }
    setErrors({});
    return password;
  }

  const fields = (label: string, autoFocus = false) => (
    <>
      <Input
        ref={passwordInput}
        name="new-password"
        type="password"
        label={label}
        autoComplete="new-password"
        hint={`At least ${MIN_PASSWORD_LENGTH} characters.`}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        error={errors.password}
        autoFocus={autoFocus}
        maxLength={MAX_PASSWORD_LENGTH}
      />
      <Input
        ref={confirmInput}
        name="confirm-password"
        type="password"
        label="Type it again"
        autoComplete="new-password"
        value={confirm}
        onChange={(e) => setConfirm(e.target.value)}
        error={errors.confirm}
        maxLength={MAX_PASSWORD_LENGTH}
      />
    </>
  );
  return { check, fields };
}

function CreateAccountForm({ onSent }: { onSent: (email: string) => void }) {
  const { account } = useAccount();
  const newPassword = useNewPassword();
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const emailInput = useRef<HTMLInputElement>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const address = email.trim();
    if (!looksLikeEmail(address)) {
      setEmailError('Enter your email address, e.g. name@example.com');
      emailInput.current?.focus();
      return;
    }
    setEmailError(null);
    const password = newPassword.check();
    if (password === null) return;
    setBusy(true);
    const r = await account.signUp(address, password);
    setBusy(false);
    if (!r.ok) setError(r.message);
    else if (r.needsEmailConfirmation) onSent(address);
    // Otherwise they're signed in already, and the page changes by itself.
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-3">
      {error && <Notice tone="danger">{error}</Notice>}
      <p className="text-sm">
        An account keeps your watchlist, price alerts and history the same here and in the extension. What's saved in this
        browser will move into it.
      </p>
      <Input
        ref={emailInput}
        name="email"
        type="email"
        label="Email"
        autoComplete="username"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        error={emailError}
        maxLength={254}
      />
      {newPassword.fields('Password')}
      <Button type="submit" fullWidth disabled={busy}>
        {busy ? 'Creating your account…' : 'Create account'}
      </Button>
    </form>
  );
}

/** Used after a reset email and from the account page. */
function NewPasswordForm({ user, onDone, onCancel }: { user: AccountUser; onDone: () => void; onCancel?: () => void }) {
  const { account } = useAccount();
  const newPassword = useNewPassword();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const password = newPassword.check();
    if (password === null) return;
    setBusy(true);
    const r = await account.updatePassword(password);
    setBusy(false);
    if (r.ok) onDone();
    else setError(r.message);
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-3">
      {error && <Notice tone="danger">{error}</Notice>}
      {/* Tells password managers which account the new password belongs to. */}
      <input type="text" name="username" autoComplete="username" value={user.email} readOnly hidden />
      {newPassword.fields('New password', onCancel !== undefined)}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save new password'}
        </Button>
        {onCancel && (
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

function SignOutButton({ onDone }: { onDone: (message: string) => void }) {
  const { account } = useAccount();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function signOut() {
    setBusy(true);
    setError(null);
    const r = await account.signOut();
    setBusy(false);
    if (r.ok) onDone("You've signed out. What you saved is still in your account.");
    else setError(r.message);
  }

  return (
    <>
      {error && <Notice tone="danger">{error}</Notice>}
      <Button variant="secondary" size="sm" disabled={busy} onClick={() => void signOut()}>
        {busy ? 'Signing out…' : 'Sign out'}
      </Button>
    </>
  );
}

function Recovering({ user, onDone }: { user: AccountUser; onDone: (message: string) => void }) {
  return (
    <Card>
      <CardBody className="space-y-4">
        <p className="text-sm">
          For <strong className="break-words text-ink-strong">{user.email}</strong>
        </p>
        <NewPasswordForm user={user} onDone={() => onDone("Your new password is saved, and you're signed in.")} />
        <div className="space-y-3 border-t border-line pt-4">
          <p className="text-sm text-ink-muted">Remembered your old password? Sign out and it will still work.</p>
          <SignOutButton onDone={onDone} />
        </div>
      </CardBody>
    </Card>
  );
}

function SignedIn({ user, onDone }: { user: AccountUser; onDone: (message: string | null) => void }) {
  // null until first opened, so focus only returns to a button after its form closes.
  const [changing, setChanging] = useState<boolean | null>(null);
  const [deleting, setDeleting] = useState<boolean | null>(null);

  return (
    <>
      <Card>
        <CardBody className="space-y-3">
          <p className="text-sm">
            Signed in as <strong className="break-words text-ink-strong">{user.email}</strong>
          </p>
          <p className="text-sm">
            Your watchlist, price alerts, comparison history and notification choices are saved to your account. You'll see
            the same ones wherever you sign in, including the extension.
          </p>
          <p className="text-sm text-ink-muted">Signing out removes them from this browser, not from your account.</p>
          <SignOutButton onDone={onDone} />
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Password" />
        <CardBody className="pt-3">
          {changing ? (
            <NewPasswordForm
              user={user}
              onDone={() => {
                setChanging(false);
                onDone('Your new password is saved.');
              }}
              onCancel={() => setChanging(false)}
            />
          ) : (
            <Button
              variant="secondary"
              size="sm"
              autoFocus={changing === false}
              onClick={() => {
                onDone(null);
                setChanging(true);
              }}
            >
              Change password
            </Button>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Delete account"
          description="Permanently deletes your account and everything saved in it. This can't be undone."
        />
        <CardBody className="pt-3">
          {deleting ? (
            <DeleteAccountForm user={user} onDone={onDone} onCancel={() => setDeleting(false)} />
          ) : (
            <Button variant="danger" size="sm" autoFocus={deleting === false} onClick={() => setDeleting(true)}>
              Delete account
            </Button>
          )}
        </CardBody>
      </Card>
    </>
  );
}

function DeleteAccountForm({
  user,
  onDone,
  onCancel,
}: {
  user: AccountUser;
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const { account } = useAccount();
  const [typed, setTyped] = useState('');
  const [mismatch, setMismatch] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (typed.trim().toLowerCase() !== user.email.toLowerCase()) {
      setMismatch("That isn't this account's email address.");
      input.current?.focus();
      return;
    }
    setMismatch(null);
    setBusy(true);
    const r = await account.deleteAccount();
    setBusy(false);
    if (r.ok) onDone('Your account and everything saved in it has been deleted.');
    else setError(r.message);
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-3">
      {error && <Notice tone="danger">{error}</Notice>}
      <Input
        ref={input}
        name="confirm-email"
        type="email"
        label={
          <>
            Type <span className="break-words">{user.email}</span> to confirm
          </>
        }
        autoComplete="off"
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        error={mismatch}
        maxLength={254}
        autoFocus
      />
      <div className="flex gap-2">
        <Button type="submit" variant="danger" disabled={busy}>
          {busy ? 'Deleting…' : 'Delete my account for good'}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
