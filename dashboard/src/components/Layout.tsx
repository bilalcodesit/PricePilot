import type { ReactNode } from 'react';
import { NavLink, Outlet } from 'react-router';
import { Logo, cn } from '@pricepilot/ui';
import { DATA_MODE } from '../config';

const NAV = [
  { to: '/', label: 'Overview', end: true },
  { to: '/products', label: 'Products' },
  { to: '/watchlist', label: 'Watchlist' },
  { to: '/alerts', label: 'Price alerts' },
  { to: '/history', label: 'History' },
  { to: '/settings', label: 'Settings' },
];

export function Layout() {
  return (
    <div className="min-h-screen bg-canvas">
      <header className="bg-navy">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-10 px-6">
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
          {DATA_MODE === 'demo' && <span className="ml-auto text-xs font-semibold text-gray-300">Demo mode</span>}
        </div>
      </header>

      <Outlet />

      <footer className="mx-auto flex max-w-6xl flex-wrap justify-between gap-3 px-6 pb-8 pt-4 text-xs text-ink-muted">
        <span>{DATA_MODE === 'demo' && 'Every price and price history here is made up, for testing. None are real shop prices.'}</span>
        <NavLink to="/design-system" className="hover:underline">
          Design system
        </NavLink>
      </footer>
    </div>
  );
}

export function PageHeader({ title, description, action }: { title: string; description?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-6xl flex-wrap items-end justify-between gap-4 px-6 pt-10">
      <div>
        <h1 className="text-3xl font-bold tracking-tight text-ink-strong">{title}</h1>
        {description && <p className="mt-1 text-[15px] text-ink">{description}</p>}
      </div>
      {action}
    </div>
  );
}

export function PageBody({ children, className }: { children: ReactNode; className?: string }) {
  return <main className={cn('mx-auto max-w-6xl space-y-4 px-6 py-6', className)}>{children}</main>;
}
