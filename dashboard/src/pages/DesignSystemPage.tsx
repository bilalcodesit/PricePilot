import type { ReactNode } from 'react';
import { Bell, Info, Plus, Trash2, TrendingDown } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  DataSourceBadge,
  EmptyState,
  Logo,
  Notice,
  Price,
  Skeleton,
  Spinner,
  Stat,
} from '@pricepilot/ui';

const swatches = [
  { name: 'Primary navy', hex: '#101828', cls: 'bg-navy' },
  { name: 'Secondary navy', hex: '#1D2939', cls: 'bg-navy-secondary' },
  { name: 'Background', hex: '#ECEFF3', cls: 'bg-canvas' },
  { name: 'White', hex: '#FFFFFF', cls: 'bg-surface' },
  { name: 'Price ticket', hex: '#FFD92E', cls: 'bg-ticket' },
  { name: 'Accent green', hex: '#16A36A', cls: 'bg-accent-600' },
  { name: 'Secondary blue', hex: '#3B82F6', cls: 'bg-info-500' },
  { name: 'Text', hex: '#344054', cls: 'bg-ink' },
];

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold tracking-tight text-ink-strong">{title}</h2>
        {description && <p className="mt-1 text-sm text-ink-muted">{description}</p>}
      </div>
      {children}
    </section>
  );
}

/** Living reference for the PricePilot design system. */
export function DesignSystemPage() {
  return (
    <div className="min-h-screen bg-canvas">
      <header className="bg-navy">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <Logo inverted size={30} />
          <Badge tone="navy" dot>
            Design system · v0.1
          </Badge>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-12 px-6 py-10">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-ink-strong">
            Never overpay for technology again.
          </h1>
          <p className="mt-2 max-w-2xl text-ink-muted">
            The visual building blocks shared by the PricePilot extension and dashboard. Every
            colour, radius and shadow comes from a single theme file.
          </p>
        </div>

        <Section title="Colour" description="Brand palette. Green signals savings; blue signals information.">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
            {swatches.map((s) => (
              <Card key={s.hex} className="overflow-hidden">
                <div className={`h-16 border-b border-line ${s.cls}`} />
                <div className="px-3 py-2.5">
                  <p className="text-xs font-semibold text-ink-strong">{s.name}</p>
                  <p className="tabular text-xs text-ink-muted">{s.hex}</p>
                </div>
              </Card>
            ))}
          </div>
        </Section>

        <Section title="Typography" description="Archivo, bundled locally (no external font requests).">
          <Card>
            <CardBody className="space-y-3">
              <p className="text-3xl font-semibold tracking-tight text-ink-strong">Display · Sony WH-1000XM5</p>
              <p className="text-xl font-semibold tracking-tight text-ink-strong">Heading · Price comparison</p>
              <p className="text-base font-bold text-ink-strong">Title · Cheapest verified offer</p>
              <p className="text-sm">Body · Prices are checked against authorised retailer data sources.</p>
              <p className="text-xs text-ink-muted">Caption · Last verified 12 minutes ago</p>
              <p className="tabular text-xl font-semibold text-ink-strong">Tabular numbers · £1,299.99 £279.00</p>
            </CardBody>
          </Card>
        </Section>

        <Section title="Buttons">
          <div className="flex flex-wrap items-center gap-3">
            <Button leadingIcon={<Bell />}>Set price alert</Button>
            <Button variant="secondary" leadingIcon={<Plus />}>Add to watchlist</Button>
            <Button variant="ghost">View history</Button>
            <Button variant="danger" leadingIcon={<Trash2 />}>Remove</Button>
            <Button size="sm">Small</Button>
            <Button size="lg">Large</Button>
            <Button disabled>Disabled</Button>
          </div>
        </Section>

        <Section title="Badges & data labels" description="Every price is labelled with where it came from.">
          <div className="flex flex-wrap items-center gap-2">
            <DataSourceBadge source="live" />
            <DataSourceBadge source="user_observed" />
            <DataSourceBadge source="demo" />
            <Badge tone="success" icon={<TrendingDown />}>Great deal</Badge>
            <Badge tone="info">Exact match · 98%</Badge>
            <Badge tone="warning">Low stock</Badge>
            <Badge tone="danger">Out of stock</Badge>
            <Badge>Headphones</Badge>
          </div>
        </Section>

        <Section title="Cards, prices & stats">
          <div className="grid gap-4 md:grid-cols-3">
            <Card className="md:col-span-2">
              <CardHeader
                title="Sony WH-1000XM5"
                description="Wireless noise-cancelling headphones · Black"
                action={<DataSourceBadge source="demo" />}
              />
              <CardBody className="flex items-end justify-between gap-4">
                <div>
                  <Price value={{ amount: 27900, currency: 'GBP' }} size="xl" />
                  <div className="mt-1 flex items-center gap-2 text-sm">
                    <Price value={{ amount: 32900, currency: 'GBP' }} size="sm" strike />
                    <span className="font-medium text-accent-700">Save £50.00</span>
                  </div>
                </div>
                <Button leadingIcon={<Bell />}>Track price</Button>
              </CardBody>
              <div className="grid grid-cols-3 gap-4 border-t border-line px-5 py-4">
                <Stat label="Lowest recorded" value="£249.00" hint="Sample data" />
                <Stat label="Average" value="£301.50" />
                <Stat label="Highest recorded" value="£379.00" />
              </div>
            </Card>
            <Card>
              <EmptyState
                title="No product detected"
                description="Open a product page on a supported retailer."
                action={<Button variant="secondary" size="sm">Learn more</Button>}
              />
            </Card>
          </div>
        </Section>

        <Section title="Feedback">
          <div className="grid gap-3 md:grid-cols-2">
            <Notice tone="info" icon={<Info />} title="Price tracking recently started">
              We've only recorded 3 days of prices for this product, so history is limited.
            </Notice>
            <Notice tone="warning" icon={<Info />} title="Demo mode">
              Prices shown are sample data for testing, not real retailer prices.
            </Notice>
            <Notice tone="danger" title="Couldn't identify this product">
              We found more than one price on the page and won't guess which is correct.
            </Notice>
            <Card>
              <CardBody className="flex items-center gap-4">
                <Spinner />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-3 w-2/3" />
                  <Skeleton className="h-3 w-1/3" />
                </div>
              </CardBody>
            </Card>
          </div>
        </Section>
      </main>
    </div>
  );
}
