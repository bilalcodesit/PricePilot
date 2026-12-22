import { Component, StrictMode, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { AccountProvider, Notice, StoreProvider } from '@pricepilot/ui';
import { cloud } from '../services/cloud';
import { createLogger } from '../services/logger';

const log = createLogger('ui');

/** Catches render errors so a bug shows a message instead of a blank panel. */
class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override componentDidCatch(error: Error, info: ErrorInfo) {
    log.error('Render error', error, info.componentStack);
  }
  override render() {
    if (this.state.error) {
      return (
        <div className="p-4">
          <Notice tone="danger" title="Something went wrong">
            PricePilot hit an unexpected error. Close and reopen it to try again.
          </Notice>
        </div>
      );
    }
    return this.props.children;
  }
}

export function mount(app: ReactNode) {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ErrorBoundary>
        <AccountProvider account={cloud.account}>
          <StoreProvider store={cloud.store}>{app}</StoreProvider>
        </AccountProvider>
      </ErrorBoundary>
    </StrictMode>,
  );
}
