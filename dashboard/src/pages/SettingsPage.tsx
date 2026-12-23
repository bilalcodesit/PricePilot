import { useState } from 'react';
import { Link } from 'react-router';
import { Trash2 } from 'lucide-react';
import { STORAGE_KEYS, normaliseNotificationPrefs } from '@pricepilot/shared';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Notice,
  Switch,
  buttonClassName,
  useAccount,
  useStore,
  useStoredValue,
} from '@pricepilot/ui';
import { PageBody, PageHeader } from '../components/Layout';
import { useSave } from '../components/saving';
import { DATA_MODE } from '../config';
import { SERVER_COMMAND, SUPPORTED_SHOPS } from '../live/wording';
import { clearLocalData } from '../services/localStore';

/** A summary only: everything to do with the account happens on its own page. */
function AccountSummary() {
  const { state } = useAccount();
  if (state.status === 'loading') return <p className="text-sm text-ink-muted">Checking whether you're signed in…</p>;
  const signedIn = state.status === 'signed_in';
  return (
    <div className="flex flex-wrap items-center gap-4">
      <div className="min-w-0 flex-1 basis-56">
        <p className="truncate text-sm font-medium text-ink-strong">{signedIn ? state.user.email : 'Not signed in'}</p>
        <p className="text-sm text-ink-muted">
          {signedIn
            ? 'What you save is kept in your account.'
            : 'What you save stays in this browser. Sign in to have it in the extension too.'}
        </p>
      </div>
      <Link to="/account" className={buttonClassName('secondary', 'sm')}>
        {signedIn ? 'Manage account' : 'Sign in'}
      </Link>
    </div>
  );
}

export function SettingsPage() {
  const { state } = useAccount();
  const hasAccounts = state.status !== 'unavailable';
  const store = useStore();
  const save = useSave();
  const { value: prefs } = useStoredValue(STORAGE_KEYS.notificationPrefs, normaliseNotificationPrefs);
  const [confirming, setConfirming] = useState(false);
  const [cleared, setCleared] = useState(false);

  const updatePrefs = (patch: Partial<typeof prefs>) =>
    void save(() => store.set(STORAGE_KEYS.notificationPrefs, { ...prefs, ...patch }));

  return (
    <>
      <PageHeader title="Settings" description={hasAccounts ? 'Account, notifications and data.' : 'Notifications and data.'} />
      <PageBody className="max-w-3xl">
        {hasAccounts && (
          <Card>
            <CardHeader title="Account" />
            <CardBody>
              <AccountSummary />
            </CardBody>
          </Card>
        )}

        <Card>
          <CardHeader title="Notifications" description="How we tell you when a price hits your target." />
          <CardBody className="space-y-5">
            <Switch
              id="pref-browser"
              label="Browser notifications"
              description="Show a Chrome notification from the PricePilot extension."
              checked={prefs.browser}
              onChange={(v) => updatePrefs({ browser: v })}
            />
            <Switch
              id="pref-email"
              label="Email alerts"
              description="Not available yet."
              checked={prefs.email}
              onChange={(v) => updatePrefs({ email: v })}
              disabled
            />
            <p className="border-t border-line pt-4 text-sm text-ink-muted">
              {DATA_MODE === 'live' && "PricePilot doesn't send notifications yet. Once it does: "}You'll be notified once per price drop — not repeatedly while the price stays below your target.
            </p>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Data mode" />
          <CardBody className="space-y-3">
            <div className="flex items-center gap-2">
              <span className="text-sm text-ink-strong">Current mode:</span>
              {DATA_MODE === 'demo' ? <Badge tone="warning" dot>Demo</Badge> : <Badge tone="success" dot>Live</Badge>}
            </div>
            <p className="text-sm text-ink-muted">
              {DATA_MODE === 'live' ? (
                <>
                  Live mode shows real prices, read from {SUPPORTED_SHOPS} pages you add. They come from a server on this
                  computer, which you start with <code className="rounded bg-gray-100 px-1 text-xs">{SERVER_COMMAND}</code>.
                  It's for personal use only. Sample data is never mixed in.
                </>
              ) : (
                <>
                  Demo mode uses clearly labelled sample data. Live mode shows real prices, read from {SUPPORTED_SHOPS} pages
                  you add, and is for personal use only. The two are never mixed.
                </>
              )}{' '}
              The mode is set by the <code className="rounded bg-gray-100 px-1 text-xs">VITE_PRICEPILOT_MODE</code>{' '}
              setting in the project's <code className="rounded bg-gray-100 px-1 text-xs">.env</code> file.
            </p>
          </CardBody>
        </Card>

        {state.status === 'signed_in' && (
          <Card>
            <CardHeader title="Your data" description="Your watchlist, alerts and history are saved to your account." />
            <CardBody>
              <p className="text-sm text-ink">
                To remove them from this browser only, sign out: they stay in your account. To remove them everywhere,
                delete your account. Both are on{' '}
                <Link to="/account" className="font-medium text-ink-strong underline underline-offset-2">
                  your account page
                </Link>
                .
              </p>
            </CardBody>
          </Card>
        )}
        {(state.status === 'signed_out' || state.status === 'unavailable') && (
          <Card>
            <CardHeader title="Your data" description="Your watchlist, alerts and history are stored in this browser." />
            <CardBody className="space-y-3">
              {DATA_MODE === 'live' && (
                <p className="text-sm text-ink">
                  Products you track by address, and their price history, are kept by the PricePilot server in the project's{' '}
                  <code className="rounded bg-gray-100 px-1 text-xs">data</code> folder instead. Clearing this browser leaves
                  them alone: remove them one at a time from{' '}
                  <Link to="/products" className="font-medium text-ink-strong underline underline-offset-2">
                    Products
                  </Link>
                  .
                </p>
              )}
              {cleared && <Notice tone="success">All PricePilot data in this browser has been removed.</Notice>}
              {confirming ? (
                <div className="flex flex-wrap items-center gap-3">
                  <p className="text-sm text-ink-strong">Remove your watchlist, alerts and history from this browser?</p>
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => {
                      clearLocalData();
                      setConfirming(false);
                      setCleared(true);
                    }}
                  >
                    Yes, remove
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>
                    Cancel
                  </Button>
                </div>
              ) : (
                <Button variant="danger" size="sm" leadingIcon={<Trash2 />} onClick={() => { setCleared(false); setConfirming(true); }}>
                  Clear local data
                </Button>
              )}
            </CardBody>
          </Card>
        )}
      </PageBody>
    </>
  );
}
