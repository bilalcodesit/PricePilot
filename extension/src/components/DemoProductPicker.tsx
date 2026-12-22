import type { Product } from '@pricepilot/shared';

/** Choose a sample product to see how comparisons, history and scores look. */
export function DemoProductPicker({ products, onPick }: { products: Product[]; onPick: (id: string) => void }) {
  return (
    <ul>
      {products.map((p) => (
        <li key={p.id} className="border-t border-line">
          <button type="button" onClick={() => onPick(p.id)} className="w-full px-4 py-2.5 text-left hover:bg-gray-50">
            <span className="block text-sm font-semibold text-ink-strong">
              {p.brand} {p.modelNumber}
            </span>
            <span className="block truncate text-xs text-ink-muted">{p.name}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
