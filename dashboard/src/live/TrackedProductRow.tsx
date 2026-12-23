import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { formatMoney, type LiveProductView } from '@pricepilot/shared';
import { AvailabilityBadge, DataSourceBadge } from '@pricepilot/ui';
import { bestPrice, deliveryText, formatDayTime, joinNames, lastCheckNote, productName, shopNames } from './wording';

/** A tracked product in a list: its name, and its best confirmed price or why there isn't one. Use inside a <ul>. */
export function TrackedProductRow({ view, children }: { view: LiveProductView; /** Extra line under the name. */ children?: ReactNode }) {
  const best = bestPrice(view);
  const note = best.offer && lastCheckNote(view, best.offer);
  const checking = view.listings.some((l) => l.checking);
  const shops = shopNames(view.listings);
  return (
    <li className="flex flex-col gap-x-8 gap-y-3 px-5 py-4 sm:flex-row sm:items-start">
      <div className="min-w-0 flex-1">
        <Link to={`/products/${view.id}`} className="text-[15px] font-semibold leading-snug text-ink-strong hover:underline">
          {productName(view)}
        </Link>
        <p className="mt-0.5 text-xs text-ink-muted">
          {joinNames(shops)}
          {checking && <span className="font-semibold text-ink-strong"> · Checking now</span>}
        </p>
        {children}
      </div>
      {best.offer ? (
        <div className="sm:w-64 sm:text-right">
          <p className="text-xs text-ink-muted">{best.label}</p>
          <p className="mt-0.5 flex flex-wrap items-baseline gap-x-2 sm:justify-end">
            <span className="numerals text-2xl leading-tight text-ink-strong">{formatMoney(best.amount)}</span>
            <span className="text-sm font-semibold text-ink-strong">{best.offer.retailerName}</span>
          </p>
          <p className="text-xs text-ink-muted">
            <AvailabilityBadge availability={best.offer.availability} /> · {deliveryText(best.offer, view.beforeDelivery)}
          </p>
          <p className="mt-1 text-xs text-ink-muted">
            <DataSourceBadge source={best.offer.source} className="mr-1" /> checked {formatDayTime(best.offer.lastVerifiedAt)}
          </p>
          {note && <p className="mt-1 text-xs text-ink">{note}</p>}
        </div>
      ) : (
        <p className="text-sm text-ink sm:w-64">{best.reason}</p>
      )}
    </li>
  );
}
