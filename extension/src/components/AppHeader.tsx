import type { ReactNode } from 'react';
import { Logo } from '@pricepilot/ui';
import type { DataMode } from '@pricepilot/shared';

export function AppHeader({ mode, action }: { mode: DataMode; action?: ReactNode }) {
  return (
    <header className="flex items-center gap-4 bg-navy px-4 py-2.5">
      <Logo size={24} inverted className="mr-auto" />
      {mode === 'demo' && (
        <span className="text-xs font-semibold text-gray-300" title="Comparisons use clearly labelled sample data">
          Demo mode
        </span>
      )}
      {action}
    </header>
  );
}
