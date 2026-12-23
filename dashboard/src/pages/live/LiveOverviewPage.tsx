import { Link } from 'react-router';
import { formatMoney } from '@pricepilot/shared';
import { Card, CardHeader, DataSourceBadge, EmptyState, buttonClassName, useWatchlist } from '@pricepilot/ui';
import { PageBody, PageHeader } from '../../components/Layout';
import { SavedProductCell } from '../../components/ProductCell';
import { useSavedRows } from '../../hooks/useProducts';
import { LiveProblem } from '../../live/LiveProblem';
import { TrackedProductRow } from '../../live/TrackedProductRow';
import { useLiveProducts, useLiveStatus } from '../../live/useLive';
import { formatDayTime, shopName } from '../../live/wording';

const SHOWN = 5;
const linkClass = 'text-sm font-medium text-ink-strong underline underline-offset-2';

function Shops() {
  const { data } = useLiveStatus();
  if (!data) return null; // The products list already says what's wrong.
  return (
    <Card className="self-start">
      <CardHeader title="Shops" description="If a shop turns PricePilot away, we leave it alone for a day." />
      <ul className="mt-3 divide-y divide-line border-t border-line">
        {data.shops.map(({ retailer, blockedUntil }) => (
          <li key={retailer} className="px-5 py-3">
            <p className="text-sm font-semibold text-ink-strong">{shopName(retailer)}</p>
            <p className="text-xs text-ink-muted">
              {blockedUntil === 'unknown'
                ? "We can't tell if it has turned PricePilot away. The server's PowerShell window says why"
                : blockedUntil && Date.parse(blockedUntil) > Date.now()
                ? `Doesn't allow PricePilot. Left alone until ${formatDayTime(blockedUntil)}`
                : 'Hasn\'t turned PricePilot away'}
            </p>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function LiveOverviewPage() {
  const live = useLiveProducts();
  const products = live.data;
  const saved = useSavedRows(useWatchlist().items)
    .filter((r) => r.isReal)
    .slice(0, SHOWN);

  return (
    <>
      <PageHeader title="Overview" />
      <PageBody>
        <LiveProblem live={live} loadingLabel="Loading your products" />
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
          <div className="min-w-0 space-y-4">
            {products && (
              <Card>
                <CardHeader
                  title="Your products"
                  action={
                    products.length > 0 && (
                      <Link to="/products" className={linkClass}>
                        {products.length > SHOWN ? `See all ${products.length}` : 'Add or refresh'}
                      </Link>
                    )
                  }
                />
                {products.length === 0 ? (
                  <EmptyState
                    className="pt-1"
                    description="Paste a product page's address from a shop, and PricePilot reads its price. Add the same product from other shops to compare them."
                    title="No products yet"
                    action={
                      <Link to="/products" className={buttonClassName('primary', 'md')}>
                        Add a product
                      </Link>
                    }
                  />
                ) : (
                  <ul className="mt-3 divide-y divide-line border-t border-line">
                    {products.slice(0, SHOWN).map((p) => (
                      <TrackedProductRow key={p.id} view={p} />
                    ))}
                  </ul>
                )}
              </Card>
            )}
            {saved.length > 0 && (
              <Card>
                <CardHeader
                  title="Saved with the extension"
                  description="The price when you last had the page open."
                  action={
                    <Link to="/watchlist" className={linkClass}>
                      Watchlist
                    </Link>
                  }
                />
                <ul className="mt-3 divide-y divide-line border-t border-line">
                  {saved.map((r) => (
                    <li key={r.item.productId} className="flex items-center gap-4 px-5 py-3">
                      <div className="min-w-0 flex-1">
                        <SavedProductCell entry={r} />
                      </div>
                      <div className="text-right">
                        <p className="numerals text-lg leading-tight text-ink-strong">{r.price ? formatMoney(r.price) : '—'}</p>
                        {r.source && <DataSourceBadge source={r.source} className="mt-1 text-ink-muted" />}
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </div>
          <Shops />
        </div>
      </PageBody>
    </>
  );
}
