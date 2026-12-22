import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { AccountProvider, StoreProvider } from '@pricepilot/ui';
import './styles.css';
import { App } from './App';
import { cloud } from './services/cloud';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AccountProvider account={cloud.account}>
      <StoreProvider store={cloud.store}>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </StoreProvider>
    </AccountProvider>
  </StrictMode>,
);
