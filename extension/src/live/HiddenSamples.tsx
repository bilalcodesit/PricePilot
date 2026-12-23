/** Sample products saved in demo mode stay out of live mode. This says so, rather than let them seem lost. */
export function HiddenSamples({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <p className="text-sm text-ink-muted">
      {count === 1 ? "1 sample product saved in demo mode isn't" : `${count} sample products saved in demo mode aren't`} shown here.
    </p>
  );
}
