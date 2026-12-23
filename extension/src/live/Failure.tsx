import { Button, Notice } from '@pricepilot/ui';

/** Fixed to the bottom of the panel, so it is seen however far down the button was. */
export function Failure({ message, onDismiss }: { message: string | null; onDismiss: () => void }) {
  if (!message) return null;
  return (
    <div className="fixed inset-x-0 bottom-0 z-10 p-3">
      <Notice tone="danger" className="shadow-raised [&>div]:flex-1">
        <div className="flex items-center gap-3">
          <p className="flex-1">{message}</p>
          <Button variant="ghost" size="sm" onClick={onDismiss}>Dismiss</Button>
        </div>
      </Notice>
    </div>
  );
}
