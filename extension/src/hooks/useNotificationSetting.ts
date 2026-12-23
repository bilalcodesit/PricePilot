import { useCallback, useEffect, useRef, useState } from 'react';
import { STORAGE_KEYS } from '@pricepilot/shared';
import { chromeStore } from '../services/chromeStore';
import { notificationsOn, setNotificationsOn } from '../services/notificationSetting';

/** Whether this browser notifies about target prices. `on` is null until known, or if it can't be read. */
export function useNotificationSetting(): {
  on: boolean | null;
  failed: boolean;
  /** Rejects if it couldn't be saved. `on` changes only once it has been. */
  save: (on: boolean) => Promise<void>;
} {
  const [on, setOn] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  // Raised by every read, so a slow, older one can't undo a newer one.
  const latest = useRef(0);

  const load = useCallback(async () => {
    const turn = ++latest.current;
    try {
      const next = await notificationsOn();
      if (turn !== latest.current) return;
      setOn(next);
      setFailed(false);
    } catch {
      if (turn === latest.current) setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
    const stop = chromeStore.subscribe(STORAGE_KEYS.notificationPrefs, () => void load());
    return () => {
      latest.current++;
      stop();
    };
  }, [load]);

  const save = useCallback(async (next: boolean) => {
    await setNotificationsOn(next);
    await load();
  }, [load]);

  return { on, failed, save };
}
