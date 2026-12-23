import { useEffect, useRef, useState } from 'react';
import { LiveError, type LiveClient } from '@pricepilot/shared';
import { Button, Card, Notice, Switch } from '@pricepilot/ui';
import { useNotificationSetting } from '../hooks/useNotificationSetting';
import { useLiveStatus } from '../live/useLive';
import { SERVER_COMMAND } from '../live/wording';
import { messageOf } from '../services/errors';

/** Runs one change at a time and keeps why the last one failed. The switch stays usable, so it keeps the focus. */
function useSaving(fallback: string) {
  const busy = useRef(false);
  const [error, setError] = useState<string | null>(null);
  async function save(action: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(messageOf(e, fallback));
    } finally {
      busy.current = false;
    }
  }
  return { error, save };
}

/** Kept by the price server, so it can only be seen or changed while that is running. */
function DailyChecks({ client }: { client: LiveClient }) {
  const live = useLiveStatus(client);
  const { error, save } = useSaving("We couldn't change that. Please try again.");
  const stopped = live.error?.code === 'not_running';
  const known = !live.error && live.data !== null;
  const [tries, setTries] = useState(0);

  // Pressing either button can swap it for the other. Keep keyboard users where they were.
  const box = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  useEffect(() => {
    if (pressed.current) box.current?.querySelector('button')?.focus();
    pressed.current = false;
  }, [known]);

  async function change(on: boolean) {
    await save(async () => {
      pressed.current = true;
      try {
        live.set(await live.send((c) => c.setDailyChecks(on)));
        pressed.current = false;
      } catch (e) {
        // Said in place of the switch, so there's nothing to add.
        if (e instanceof LiveError && e.code === 'not_running') return;
        pressed.current = false;
        throw e;
      }
    });
  }
  async function tryAgain() {
    pressed.current = true;
    const ok = await live.reload();
    if (!ok) pressed.current = false;
    setTries((n) => (ok ? 0 : n + 1));
  }
  const about =
    "Only while the price server is running, and only for products you've added. If a shop turned PricePilot away, it's left alone until you press Refresh prices.";

  // After an error the last answer may be out of date, so it isn't shown as if it were known.
  if (live.error || !live.data) {
    return (
      <div ref={box}>
        <h3 className="text-sm font-medium text-ink-strong">Check prices once a day</h3>
        <p className="mt-0.5 text-sm text-ink-muted">{about}</p>
        {live.error && (
          <div className="mt-2">
            <p role="status" className="text-sm">
              {tries > 0 && 'Still no luck. '}
              {stopped ? (
                <>
                  The price server isn't running, so this can't be changed just now. Start it with{' '}
                  <code className="whitespace-nowrap font-semibold text-ink-strong">{SERVER_COMMAND}</code>.
                </>
              ) : (
                `This can't be changed just now. ${live.error.message}`
              )}
            </p>
          </div>
        )}
        {live.error && (
          <Button size="sm" variant="secondary" className="mt-2" onClick={() => void tryAgain()}>
            Try again
          </Button>
        )}
      </div>
    );
  }
  return (
    <div ref={box}>
      <Switch
        id="daily-checks"
        label="Check prices once a day"
        description={about}
        checked={live.data.dailyChecks}
        onChange={(on) => void change(on)}
      />
      {error && <Notice tone="danger" className="mt-2">{error}</Notice>}
    </div>
  );
}

/** Kept in this browser, so it works without the server. */
function Notifications() {
  const { on, failed, save: saveSetting } = useNotificationSetting();
  const { error, save } = useSaving("We couldn't save that. Please try again.");
  return (
    <div>
      {on === null ? (
        <h3 className="text-sm font-medium text-ink-strong">Notify me when a price reaches my target</h3>
      ) : (
        <Switch
          id="target-notifications"
          label="Notify me when a price reaches my target"
          description="A Chrome notification, once each time the price falls to your target. Chrome and the price server need to be open."
          checked={on}
          onChange={(next) => void save(() => saveSetting(next))}
        />
      )}
      {error && <Notice tone="danger" className="mt-2">{error}</Notice>}
      {failed && !error && <Notice tone="danger" className="mt-2">We couldn't read this setting. Close the panel and open it again.</Notice>}
    </div>
  );
}

/** Settings that only mean something with real prices. */
export function LiveSwitches({ client }: { client: LiveClient }) {
  return (
    <Card className="p-4">
      <h2 className="text-base font-bold text-ink-strong">Watching prices</h2>
      <div className="mt-3 divide-y divide-line [&>*]:py-4 [&>*:first-child]:pt-0 [&>*:last-child]:pb-0">
        <DailyChecks client={client} />
        <Notifications />
      </div>
    </Card>
  );
}
