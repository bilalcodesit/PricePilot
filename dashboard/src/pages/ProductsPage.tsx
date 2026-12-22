import { useMemo, useState } from 'react';
import { BookmarkCheck, BookmarkPlus, Search } from 'lucide-react';
import { formatMoney, getProduct, listBrowsableProducts, type ProductCategory } from '@pricepilot/shared';
import { Button, Card, DealScorePill, EmptyState, Input, SegmentedControl, useWatchlist } from '@pricepilot/ui';
import { PageBody, PageHeader } from '../components/Layout';
import { ProductCell } from '../components/ProductCell';
import { useSave } from '../components/saving';
import { DATA_MODE } from '../config';

type Filter = 'all' | ProductCategory;
const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'headphones', label: 'Headphones' },
  { value: 'monitors', label: 'Monitors' },
  { value: 'pc_components', label: 'PC components' },
] as const;

export function ProductsPage() {
  const watchlist = useWatchlist();
  const save = useSave();
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');

  const products = useMemo(() => {
    const q = query.trim().toLowerCase();
    return listBrowsableProducts(DATA_MODE)
      .filter((p) => filter === 'all' || p.category === filter)
      .filter((p) => !q || `${p.name} ${p.brand} ${p.modelNumber ?? ''}`.toLowerCase().includes(q))
      .map((p) => {
        const r = getProduct(p.id, DATA_MODE);
        return { product: p, view: r.status === 'ok' ? r.view : null };
      });
  }, [filter, query]);

  return (
    <>
      <PageHeader title="Products" description="Browse tracked products and add them to your watchlist." />
      <PageBody>
        {DATA_MODE === 'live' ? (
          <Card>
            <EmptyState
              title="Live product data isn't connected yet"
              description="Products appear here once authorised retailer data sources are connected."
            />
          </Card>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <SegmentedControl ariaLabel="Category" size="md" options={FILTERS} value={filter} onChange={setFilter} />
              <Input
                name="product-search"
                aria-label="Search products"
                placeholder="Search by name, brand or model"
                prefix={<Search className="size-4" />}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="w-full sm:w-72"
                maxLength={80}
              />
            </div>
            <Card className="overflow-x-auto">
              {products.length === 0 ? (
                <EmptyState title="No products match" description="Try a different search or category." />
              ) : (
                <table className="w-full min-w-[720px] text-left">
                  <thead>
                    <tr className="border-b border-line text-xs font-medium text-ink-muted">
                      <th className="px-5 py-3 font-medium">Product</th>
                      <th className="px-5 py-3 font-medium">Best price</th>
                      <th className="px-5 py-3 font-medium">Retailers</th>
                      <th className="px-5 py-3 font-medium">Deal Score</th>
                      <th className="px-5 py-3" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {products.map(({ product, view }) => {
                      const saved = !!watchlist.get(product.id);
                      return (
                        <tr key={product.id}>
                          <td className="px-5 py-3">
                            <ProductCell product={product} />
                          </td>
                          <td className="px-5 py-3">
                            <p className="numerals text-lg leading-tight text-ink-strong">
                              {view?.cheapest ? formatMoney(view.cheapest.comparableAmount) : '—'}
                            </p>
                            <p className="whitespace-nowrap text-xs text-ink-muted">{view?.cheapest?.retailerName}</p>
                          </td>
                          <td className="tabular px-5 py-3 text-sm">{view?.offers.length ?? 0}</td>
                          <td className="px-5 py-3">{view && <DealScorePill deal={view.dealScore} />}</td>
                          <td className="px-5 py-3 text-right">
                            <Button
                              size="sm"
                              variant={saved ? 'ghost' : 'secondary'}
                              leadingIcon={saved ? <BookmarkCheck /> : <BookmarkPlus />}
                              onClick={() => void save(() => (saved ? watchlist.remove(product.id) : watchlist.add(product.id)))}
                            >
                              {saved ? 'Saved' : 'Save'}
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </Card>
          </>
        )}
      </PageBody>
    </>
  );
}
