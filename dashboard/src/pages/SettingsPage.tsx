import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { STORAGE_KEYS, normaliseNotificationPrefs } from '@pricepilot/shared';
import { Badge, Button, Card, CardBody, CardHeader, Notice, Switch, useStore, useStoredValue } from '@pricepilot/ui';
import { PageBody, PageHeader } from '../components/Layout';
import { DATA_MODE } from '../config';
import { clearLocalData } from '../services/localStore';

export function SettingsPage() {
  const store = useStore();
  const { value: prefs } = useStoredValue(STORAGE_KEYS.notificationPrefs, normaliseNotificationPrefs);
  const [confirming, setConfirming] = useState(false);
  const [cleared, setCleared] = useState(false);

  const updatePrefs = (patch: Partial<typeof prefs>) =>
    void store.set(STORAGE_KEYS.notificationPrefs, { ...prefs, ...patch });

  return (
    <>
      <PageHeader title="Settings" description="Account, notifications and data." />
      <PageBody className="max-w-3xl">
        <Card>
          <CardHeader title="Account" />
          <CardBody className="flex items-center gap-4">
            <div className="flex-1">
              <p className="text-sm font-medium text-ink-strong">Not signed in</p>
              <p className="text-sm text-ink-muted">
                Accounts arrive in a later milestone. Until then, your watchlist is stored only in this browser.
              </p>
            </div>
            <Button variant="secondary" size="sm" disabled>
              Sign in
            </Button>
          </CardBody>
        </Card>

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
              description="Requires an account (coming in a later milestone)."
              checked={prefs.email}
              onChange={(v) => updatePrefs({ email: v })}
              disabled
            />
            <p className="border-t border-line pt-4 text-sm text-ink-muted">
              You'll be notified once per price drop — not repeatedly while the price stays below your target.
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
              Demo mode uses clearly labelled sample data. Live mode uses only authorised retailer data sources, and the
              two are never mixed. The mode is set by the <code className="rounded bg-gray-100 px-1 text-xs">VITE_PRICEPILOT_MODE</code>{' '}
              setting in the project's <code className="rounded bg-gray-100 px-1 text-xs">.env</code> file.
            </p>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Your data" description="PricePilot stores your watchlist, alerts and history in this browser." />
          <CardBody className="space-y-3">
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
      </PageBody>
    </>
  );
}
