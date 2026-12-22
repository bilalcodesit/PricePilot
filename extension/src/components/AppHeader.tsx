import { Logo } from '@pricepilot/ui';
import type { DataMode } from '@pricepilot/shared';

export function AppHeader({ mode }: { mode: DataMode }) {
  return (
    <header className="flex items-center justify-between bg-navy px-4 py-2.5">
      <Logo size={24} inverted />
      {mode === 'demo' && (
        <span className="text-xs font-semibold text-gray-300" title="Comparisons use clearly labelled sample data">
          Demo mode
        </span>
      )}
    </header>
  );
}
