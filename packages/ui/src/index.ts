export { cn } from './cn';

// Base components
export { Button, buttonClassName, type ButtonProps, type ButtonVariant, type ButtonSize } from './components/Button';
export { Card, CardHeader, CardBody, type CardHeaderProps } from './components/Card';
export { Badge, type BadgeProps, type BadgeTone } from './components/Badge';
export { DataSourceBadge } from './components/DataSourceBadge';
export { Price, type PriceProps } from './components/Price';
export { Logo, LogoMark } from './components/Logo';
export { Spinner, Skeleton, EmptyState, Notice } from './components/Feedback';
export { Stat, type StatProps } from './components/Stat';
export { Input, type InputProps } from './components/Input';
export { SegmentedControl, type SegmentedOption } from './components/SegmentedControl';
export { RetailerLink } from './components/ExternalLink';
export { ProductThumb, CATEGORY_LABELS } from './components/ProductThumb';
export { AvailabilityBadge, AVAILABILITY_LABELS } from './components/AvailabilityBadge';
export { Switch, type SwitchProps } from './components/Switch';

// Product feature components
export { ProductSummary } from './product/ProductSummary';
export { DealScoreCard, DealScorePill, ScoreScale } from './product/DealScoreCard';
export { PriceTicket, type PriceTicketProps } from './product/PriceTicket';
export { ComparisonList } from './product/ComparisonList';
export { PriceHistoryChart } from './product/PriceHistoryChart';
export { PriceAlertForm } from './product/PriceAlertForm';
export { ProductDetail } from './product/ProductDetail';

// Data hooks
export {
  StoreProvider,
  useStore,
  useStoredValue,
  useWatchlist,
  useComparisonHistory,
  type WatchlistApi,
} from './hooks/store';

// Account
export { AccountProvider, useAccount } from './account/account';
export { SignInForm } from './account/SignInForm';
