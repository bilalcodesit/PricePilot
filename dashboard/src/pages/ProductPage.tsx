import { useEffect, useMemo } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import { getProduct } from '@pricepilot/shared';
import { Card, EmptyState, ProductDetail, useComparisonHistory } from '@pricepilot/ui';
import { PageBody, PageHeader } from '../components/Layout';
import { useSave } from '../components/saving';
import { DATA_MODE } from '../config';

/** Demo mode only: LiveProductPage is the real one. */
export function ProductPage() {
  const { productId = '' } = useParams();
  const history = useComparisonHistory();
  const save = useSave();
  const result = useMemo(() => getProduct(productId, DATA_MODE), [productId]);

  useEffect(() => {
    if (result.status === 'ok') void save(() => history.record(productId), "We couldn't add this to your history.");
  }, [productId, result.status]);

  return (
    <>
      <PageHeader
        title={result.status === 'ok' ? `${result.view.product.brand} ${result.view.product.modelNumber ?? ''}`.trim() : 'Product'}
        action={
          <Link to="/products" className="inline-flex items-center gap-1 text-sm font-medium text-ink-muted hover:text-ink-strong">
            <ArrowLeft className="size-4" /> Products
          </Link>
        }
      />
      <PageBody>
        {result.status === 'ok' ? (
          <ProductDetail view={result.view} layout="wide" />
        ) : (
          <Card>
            <EmptyState title="Product not found" description="We couldn't find that product." />
          </Card>
        )}
      </PageBody>
    </>
  );
}
