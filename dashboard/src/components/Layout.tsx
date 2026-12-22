import { useState, type ReactNode, type Ref } from 'react';
import { NavLink, Outlet } from 'react-router';
import { Logo, cn, useAccount } from '@pricepilot/ui';
import { DATA_MODE } from '../config';
import { SaveErrors } from './saving';

const NAV = [
  { to: '/', label: 'Overview', end: true },
  { to: '/products', label: 'Products' },
  { to: '/watchlist', label: 'Watchlist' },
  { to: '/alerts', label: 'Price alerts' },
  { to: '/history', label: 'History' },
  { to: '/settings', label: 'Settings' },
];

/** "Sign in", or whose account this is. Nothing when accounts aren't available. */
function AccountLink() {
  const { state } = useAccount();
  if (state.status !== 'signed_in' && state.status !== 'signed_out') return null;
  const email = state.status === 'signed_in' ? state.user.email : null;
  return (
    <NavLink
      to="/account"
      title={email ?? undefined}
      aria-label={email ? `Your account: ${email}` : undefined}
      className={({ isActive }) =>
        cn('max-w-32 truncate md:max-w-44 text-sm font-semibold hover:text-white', isActive ? 'text-white' : 'text-gray-300')
      }
    >
      {email ?? 'Sign in'}
    </NavLink>
  );
}

/** Says when the account can't be reached. Keeps its place while trying again. */
function SyncProblem() {
  const { account, sync } = useAccount();
  const [retrying, setRetrying] = useState<string | null>(null);
  const message = sync.status === 'error' ? sync.message : retrying;
  if (!message) return null;

  async function retry() {
    setRetrying(message);
    await account.refresh();
    setRetrying(null);
  }

  return (
    <div role="status" className="border-b border-line bg-surface">
      <p className="mx-auto max-w-6xl px-6 py-2.5 text-sm text-ink">
        {message}{' '}
        <button
          type="button"
          onClick={() => void retry()}
          disabled={retrying !== null}
          className="font-semibold text-ink-strong underline underline-offset-2 disabled:no-underline"
        >
          {retrying === null ? 'Try again' : 'Trying again…'}
        </button>
      </p>
    </div>
  );
}

export function Layout() {
  return (
    <div className="min-h-screen bg-canvas">
      <header className="bg-navy">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 px-6 md:gap-x-10">
          <div className="flex py-3.5">
            <Logo inverted size={26} />
          </div>
          <nav className="-mx-6 flex gap-6 overflow-x-auto px-6 [scrollbar-width:none] max-md:order-last max-md:w-screen md:mx-0 md:px-0" aria-label="Main">
            {NAV.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                end={n.end}
                className={({ isActive }) =>
                  cn(
                    'whitespace-nowrap border-y-[3px] border-t-transparent py-2.5 text-sm font-semibold transition-colors md:py-4',
                    isActive ? 'border-b-white text-white' : 'border-b-transparent text-gray-300 hover:text-white',
                  )
                }
              >
                {n.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-4 md:gap-5">
            {DATA_MODE === 'demo' && <span className="text-xs font-semibold text-gray-300">Demo mode</span>}
            <AccountLink />
          </div>
        </div>
      </header>

      <SyncProblem />

      <SaveErrors>
        <Outlet />
      </SaveErrors>

      <footer className="mx-auto flex max-w-6xl flex-wrap justify-between gap-3 px-6 pb-8 pt-4 text-xs text-ink-muted">
        <span>{DATA_MODE === 'demo' && 'Unless a price is marked "Seen on page", it and its price history are made up, for testing. They are not real shop prices.'}
          {DATA_MODE === 'live' && "Prices can change after we read them. Check the shop's page before you buy."}</span>
        <NavLink to="/design-system" className="hover:underline">
          Design system
        </NavLink>
      </footer>
    </div>
  );
}

export function PageHeader({
  title,
  description,
  action,
  titleRef,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  /** For moving focus to the heading when the page's content is swapped. */
  titleRef?: Ref<HTMLHeadingElement>;
}) {
  return (
    <div className="mx-auto flex max-w-6xl flex-wrap items-end justify-between gap-4 px-6 pt-10">
      <div>
        <h1
          ref={titleRef}
          tabIndex={titleRef ? -1 : undefined}
          className="text-3xl font-bold tracking-tight text-ink-strong outline-none"
        >
          {title}
        </h1>
        {description && <p className="mt-1 text-[15px] text-ink">{description}</p>}
      </div>
      {action}
    </div>
  );
}

export function PageBody({ children, className }: { children: ReactNode; className?: string }) {
  return <main className={cn('mx-auto max-w-6xl space-y-4 px-6 py-6', className)}>{children}</main>;
}
