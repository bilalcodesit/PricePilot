import type { DealClassification, DealScore } from '@pricepilot/shared';
import { Card, CardBody, CardHeader } from '../components/Card';
import { cn } from '../cn';

/** Colour per classification. Green = good for the shopper. */
const TONE: Record<DealClassification, { bar: string; text: string }> = {
  excellent: { bar: '#16A36A', text: 'text-accent-700' },
  good: { bar: '#16A36A', text: 'text-accent-700' },
  fair: { bar: '#3B82F6', text: 'text-info-700' },
  below_average: { bar: '#DC6803', text: 'text-warning-700' },
  poor: { bar: '#D92D20', text: 'text-danger-700' },
  insufficient_data: { bar: '#98A2B3', text: 'text-ink-muted' },
};

const CONFIDENCE_LABEL = { high: 'High confidence', medium: 'Medium confidence', low: 'Low confidence' } as const;

/** Where the score falls between a poor and an excellent price. */
export function ScoreScale({ score, classification }: { score: number | null; classification: DealClassification }) {
  return (
    <div aria-hidden>
      <div className="relative h-2.5 bg-gray-200">
        {score !== null && (
          <div className="h-full" style={{ width: `${score}%`, background: TONE[classification].bar }} />
        )}
        {[25, 50, 75].map((t) => (
          <span key={t} className="absolute inset-y-0 w-px bg-surface" style={{ left: `${t}%` }} />
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-ink-muted">
        <span>Overpriced</span>
        <span>Great price</span>
      </div>
    </div>
  );
}

/** Compact score, e.g. for lists and the popup. */
export function DealScorePill({ deal }: { deal: DealScore }) {
  return (
    <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap" title={`Deal Score: ${deal.label}`}>
      <span className="numerals text-lg leading-none text-ink-strong">{deal.score ?? '–'}</span>
      <span className={cn('text-xs font-semibold', TONE[deal.classification].text)}>{deal.label}</span>
    </span>
  );
}

const REASON_MARK = {
  positive: { mark: '+', label: 'In its favour:', className: 'text-accent-700' },
  negative: { mark: '−', label: 'Against it:', className: 'text-danger-700' },
  neutral: { mark: '·', label: 'Note:', className: 'text-ink-muted' },
};

export function DealScoreCard({ deal, className }: { deal: DealScore; className?: string }) {
  const t = TONE[deal.classification];
  return (
    <Card className={className}>
      <CardHeader
        title="Deal Score"
        action={<span className="text-xs text-ink-muted">{CONFIDENCE_LABEL[deal.confidence]}</span>}
      />
      <CardBody className="pt-3">
        <div className="mb-3 flex items-baseline gap-3">
          <span className="numerals text-5xl leading-none text-ink-strong">
            {deal.score ?? '–'}
            <span className="ml-1 text-base font-medium text-ink-muted">/100</span>
          </span>
          <span className={cn('text-lg font-bold', t.text)}>{deal.label}</span>
        </div>
        <ScoreScale score={deal.score} classification={deal.classification} />
        {deal.score === null && <p className="mt-3 text-sm">We need more data before scoring this deal.</p>}
        <ul className="mt-4 space-y-1.5">
          {deal.reasons.map((r) => {
            const m = REASON_MARK[r.tone];
            return (
              <li key={r.text} className="flex gap-2 text-sm">
                <span className={cn('w-3 shrink-0 text-center font-bold', m.className)}>
                  <span aria-hidden>{m.mark}</span>
                  <span className="sr-only">{m.label}</span>
                </span>
                <span>{r.text}</span>
              </li>
            );
          })}
        </ul>
        <p className="mt-4 text-xs leading-relaxed text-ink-muted">
          Based on prices we've recorded and offers we've checked. We ignore retailers' own "was" prices. This is not a
          prediction of future prices.
        </p>
      </CardBody>
    </Card>
  );
}
