import { useState, type FormEvent, type ReactNode } from 'react';
import { Button } from '../components/Button';
import { Notice } from '../components/Feedback';
import { Input } from '../components/Input';
import { useAccount } from './account';

/** Email and password sign-in. `children` sits under the button, e.g. links. */
export function SignInForm({ children, className }: { children?: ReactNode; className?: string }) {
  const { account } = useAccount();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!email.trim() || !password) return setError('Enter your email and password.');
    setBusy(true);
    setError(null);
    const r = await account.signIn(email.trim(), password);
    setBusy(false);
    if (!r.ok) setError(r.message);
  }

  return (
    <form onSubmit={submit} noValidate className={className}>
      <div className="space-y-3">
        {error && <Notice tone="danger">{error}</Notice>}
        <Input name="email" type="email" label="Email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} />
        <Input name="password" type="password" label="Password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} maxLength={72} />
        <Button type="submit" fullWidth disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>
        {children}
      </div>
    </form>
  );
}
