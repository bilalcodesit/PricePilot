import { formatMoney, type LiveProductView } from '@pricepilot/shared';
import { AvailabilityBadge, DataSourceBadge } from '@pricepilot/ui';
import { bestPrice, deliveryText, formatDayTime, joinNames, lastCheckNote, productName, shopNames, targetText } from './wording';

/** A tracked product in the list: its name, and its best confirmed price or why there isn't one. Use inside a <ul>. */
export function TrackedProductRow({ view, onOpen }: { view: LiveProductView; onOpen: () => void }) {
  const best = bestPrice(view);
  const note = best.offer && lastCheckNote(view, best.offer);
  const target = targetText(view);
  const checking = view.listings.some((l) => l.checking);
  return (
    <li className="px-4 py-3">
      <button type="button" onClick={onOpen} className="line-clamp-3 text-left text-[15px] font-semibold leading-snug text-ink-strong hover:underline">
        {productName(view)}
      </button>
      <p className="mt-0.5 text-xs text-ink-muted">
        {joinNames(shopNames(view.listings))}
        {checking && <span className="font-semibold text-ink-strong"> · Checking now</span>}
      </p>
      {best.offer ? (
        <>
          <p className="mt-2 flex flex-wrap items-baseline gap-x-2">
            <span className="numerals text-2xl leading-none text-ink-strong">{formatMoney(best.amount)}</span>
            <span className="text-sm font-semibold text-ink-strong">{best.offer.retailerName}</span>
            <span className="text-xs text-ink-muted">{best.label}</span>
          </p>
          <p className="mt-1 text-xs text-ink-muted">
            <AvailabilityBadge availability={best.offer.availability} /> · {deliveryText(best.offer, view.beforeDelivery)}
          </p>
          <p className="mt-1 text-xs text-ink-muted">
            <DataSourceBadge source={best.offer.source} className="mr-1" /> checked {formatDayTime(best.offer.lastVerifiedAt)}
          </p>
          {note && <p className="mt-1 text-xs">{note}</p>}
        </>
      ) : (
        <p className="mt-1.5 text-sm">{best.reason}</p>
      )}
      {target && (
        <p className="mt-1 text-xs">
          Your target: {formatMoney(view.target!.amount)}
          {target.reached && <strong className="font-semibold text-accent-700"> reached</strong>}
        </p>
      )}
    </li>
  );
}
