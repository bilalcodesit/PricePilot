import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router';
import { Button, Notice } from '@pricepilot/ui';

type Save = (action: () => Promise<void>, context?: string) => Promise<boolean>;

const SaveContext = createContext<Save | null>(null);

/**
 * Saving can fail (no connection, full storage). Every screen saves through
 * `useSave`, and a failure appears here, fixed to the bottom of the window so
 * it is seen however far down the page the button was.
 */
export function SaveErrors({ children }: { children: ReactNode }) {
  const [error, setError] = useState<string | null>(null);
  const { pathname } = useLocation();
  useEffect(() => setError(null), [pathname]);

  const save = useCallback<Save>(async (action, context) => {
    setError(null);
    try {
      await action();
      return true;
    } catch (e) {
      const message = e instanceof Error && e.message ? e.message : 'Something went wrong. Please try again.';
      setError(context ? `${context} ${message}` : message);
      return false;
    }
  }, []);

  return (
    <SaveContext.Provider value={save}>
      {children}
      {error && (
        <div className="fixed inset-x-0 bottom-0 z-10 mx-auto max-w-2xl p-4">
          <Notice tone="danger" className="shadow-raised [&>div]:flex-1">
            <div className="flex items-center gap-4">
              <p className="flex-1">{error}</p>
              <Button variant="ghost" size="sm" onClick={() => setError(null)}>
                Dismiss
              </Button>
            </div>
          </Notice>
        </div>
      )}
    </SaveContext.Provider>
  );
}

/**
 * Run something that saves. Resolves to whether it worked; a failure is shown
 * to the shopper. `context` goes before the reason when it isn't obvious what failed.
 */
export function useSave(): Save {
  const save = useContext(SaveContext);
  if (!save) throw new Error('useSave must be used inside <SaveErrors>');
  return save;
}
