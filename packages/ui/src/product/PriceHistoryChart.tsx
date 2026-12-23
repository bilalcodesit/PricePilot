import { useMemo, useState } from 'react';
import { Info } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  MIN_HISTORY_SPAN_DAYS,
  computeHistoryStats,
  filterLastDays,
  formatMoney,
  type HistoryPoint,
  type PriceSource,
} from '@pricepilot/shared';
import { Card, CardBody, CardHeader } from '../components/Card';
import { DataSourceBadge } from '../components/DataSourceBadge';
import { EmptyState, Notice } from '../components/Feedback';
import { SegmentedControl } from '../components/SegmentedControl';
import { Stat } from '../components/Stat';
import { cn } from '../cn';

/** Chart colours — validated for colour-blind separation and ≥3:1 contrast on white. */
const LINE = '#101828';
const TARGET = '#16A36A';
const GRID = '#D9DEE6';
const AXIS_TEXT = '#667085';

type Range = '30' | '90' | 'all';
const RANGES = [
  { value: '30', label: '30D' },
  { value: '90', label: '90D' },
  { value: 'all', label: 'All' },
] as const;

const shortDate = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const longDate = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const axisPounds = (p: number) => `£${Math.round(p / 100).toLocaleString('en-GB')}`;

export interface PriceHistoryChartProps {
  points: readonly HistoryPoint[];
  source: PriceSource;
  /** Target price (pence) to draw as a reference line. */
  targetPrice?: number | null;
  height?: number;
  now?: Date;
  className?: string;
}

interface TooltipProps {
  active?: boolean;
  payload?: Array<{ payload: HistoryPoint }>;
}

function ChartTooltip({ active, payload }: TooltipProps) {
  const p = active && payload?.[0]?.payload;
  if (!p) return null;
  return (
    <div className="rounded-control border border-line bg-surface px-3 py-2 shadow-raised">
      <p className="text-xs text-ink-muted">{longDate(p.date)}</p>
      <p className="tabular text-sm font-semibold text-ink-strong">{formatMoney(p.price)}</p>
      <p className="text-[11px] text-ink-muted">Lowest in-stock price that day</p>
    </div>
  );
}

export function PriceHistoryChart({ points, source, targetPrice, height = 200, now, className }: PriceHistoryChartProps) {
  const [range, setRange] = useState<Range>('90');
  const todayKey = (now ?? new Date()).toISOString().slice(0, 10);

  const data = useMemo(
    () => (range === 'all' ? [...points] : filterLastDays(points, Number(range), new Date(`${todayKey}T23:59:59Z`))),
    [points, range, todayKey],
  );
  const stats = useMemo(() => computeHistoryStats(data), [data]);
  const allStats = useMemo(() => computeHistoryStats(points), [points]);
  const sufficient = !!allStats && allStats.spanDays >= MIN_HISTORY_SPAN_DAYS;

  const yDomain = useMemo(() => {
    if (!stats) return [0, 1];
    const lo = Math.min(stats.lowest, targetPrice ?? Infinity);
    const hi = Math.max(stats.highest, targetPrice ?? -Infinity);
    const pad = Math.max((hi - lo) * 0.15, hi * 0.02);
    return [Math.max(0, Math.floor((lo - pad) / 100) * 100), Math.ceil((hi + pad) / 100) * 100];
  }, [stats, targetPrice]);

  return (
    <Card className={className}>
      <CardHeader
        title="Price history"
        description="Lowest in-stock price per day across retailers"
        action={<DataSourceBadge source={source} />}
      />
      <CardBody className="pt-4">
        {points.length === 0 ? (
          <EmptyState
            title="No price history yet"
            description="We haven't recorded any prices for this product yet. History builds up automatically once tracking starts."
          />
        ) : (
          <>
            {!sufficient && allStats && (
              <Notice tone="info" icon={<Info />} title="Price tracking started recently" className="mb-4">
                We've recorded {allStats.count} day{allStats.count === 1 ? '' : 's'} of prices so far. Lowest, highest and
                average figures become meaningful after about {MIN_HISTORY_SPAN_DAYS} days.
              </Notice>
            )}

            <div className="mb-3 flex items-center justify-between gap-2">
              <p className="text-xs text-ink-muted">
                {stats ? `${shortDate(stats.firstDate)} – ${shortDate(stats.lastDate)}` : 'No data in this range'}
              </p>
              <SegmentedControl ariaLabel="History range" options={RANGES} value={range} onChange={setRange} />
            </div>

            {data.length >= 2 ? (
              <div style={{ height }} className="-ml-2">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
                    <CartesianGrid stroke={GRID} strokeDasharray="0" vertical={false} />
                    <XAxis
                      dataKey="date"
                      tickFormatter={shortDate}
                      tick={{ fill: AXIS_TEXT, fontSize: 11 }}
                      tickLine={false}
                      axisLine={{ stroke: GRID }}
                      minTickGap={28}
                    />
                    <YAxis
                      domain={yDomain}
                      tickFormatter={axisPounds}
                      tick={{ fill: AXIS_TEXT, fontSize: 11 }}
                      tickLine={false}
                      axisLine={false}
                      width={52}
                      tickCount={4}
                    />
                    <Tooltip
                      content={<ChartTooltip />}
                      cursor={{ stroke: '#98A2B3', strokeWidth: 1, strokeDasharray: '3 3' }}
                      isAnimationActive={false}
                    />
                    {targetPrice != null && (
                      <ReferenceLine
                        y={targetPrice}
                        stroke={TARGET}
                        strokeDasharray="5 4"
                        strokeWidth={1.5}
                        label={{
                          value: `Your target ${formatMoney(targetPrice)}`,
                          position: 'insideBottomRight',
                          fill: '#108656',
                          fontSize: 11,
                          fontWeight: 600,
                        }}
                      />
                    )}
                    <Area
                      type="stepAfter"
                      dataKey="price"
                      stroke={LINE}
                      strokeWidth={2}
                      fill={LINE}
                      fillOpacity={0.05}
                      dot={false}
                      activeDot={{ r: 4, stroke: '#FFFFFF', strokeWidth: 2, fill: LINE }}
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <p className="py-8 text-center text-sm text-ink-muted">Not enough data points in this range to draw a chart.</p>
            )}

            {stats && (
              <div className="mt-4 grid grid-cols-2 gap-4 border-t border-line pt-4 sm:grid-cols-4">
                <Stat label={source === 'scraped' ? 'Latest' : 'Current'} value={formatMoney(stats.current)} />
                <Stat label="Lowest" value={formatMoney(stats.lowest)} hint={shortDate(stats.lowestDate)} />
                <Stat label="Average" value={formatMoney(stats.average)} />
                <Stat label="Highest" value={formatMoney(stats.highest)} hint={shortDate(stats.highestDate)} />
              </div>
            )}
            {stats && stats.count >= 2 && (
              <p className="mt-3 text-xs text-ink-muted">
                Movement over this period:{' '}
                <span
                  className={cn(
                    'tabular font-semibold',
                    stats.change < 0 ? 'text-accent-700' : stats.change > 0 ? 'text-danger-700' : 'text-ink',
                  )}
                >
                  {stats.change === 0
                    ? 'no change'
                    : `${stats.change < 0 ? '▼' : '▲'} ${formatMoney(Math.abs(stats.change))} (${Math.abs(stats.changePct * 100).toFixed(1)}%)`}
                </span>
              </p>
            )}

            <details className="mt-3 text-xs text-ink-muted">
              <summary className="cursor-pointer select-none hover:text-ink-strong">View as table</summary>
              <div className="mt-2 max-h-48 overflow-y-auto rounded-control border border-line">
                <table className="w-full text-left">
                  <thead className="sticky top-0 bg-gray-50">
                    <tr>
                      <th className="px-3 py-1.5 font-medium">Date</th>
                      <th className="px-3 py-1.5 text-right font-medium">Lowest price</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...data].reverse().map((p) => (
                      <tr key={p.date} className="border-t border-line">
                        <td className="px-3 py-1.5">{longDate(p.date)}</td>
                        <td className="tabular px-3 py-1.5 text-right text-ink-strong">{formatMoney(p.price)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </>
        )}
      </CardBody>
    </Card>
  );
}
