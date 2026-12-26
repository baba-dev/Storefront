import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AnnouncerProvider, ToastProvider } from '@storefront/ui';
import '@storefront/ui/styles.css';
import '@fontsource-variable/plus-jakarta-sans';
import './app.css';
import './polish.css';
import './features/onboarding/onboarding.css';
import './retail.css';
import { App } from './App';
import { CustomerDisplayScreen } from './features/register/CustomerDisplay';
import { SharedReceiptScreen } from './features/register/SharedReceipt';
import { SessionProvider } from './state/session';
import { StorefrontApiError } from './lib/api';
import { applyTheme, usePrefs } from './state/prefs';
import { registerServiceWorker } from './pwa/register';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000, refetchOnWindowFocus: false,
      retry: (count, error) => !(error instanceof StorefrontApiError && error.status >= 400 && error.status < 500) && count < 2,
    },
  },
});

applyTheme(usePrefs.getState().theme);
window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change', () => { if (usePrefs.getState().theme === 'system') applyTheme('system'); });

const node = document.getElementById('root');
if (!node) throw new Error('Missing application root');
const displayOnly=window.location.pathname==='/customer-display';
const receiptOnly=window.location.pathname==='/shared-receipt';
createRoot(node).render(
  receiptOnly ? <React.StrictMode><SharedReceiptScreen /></React.StrictMode> : displayOnly ? <React.StrictMode><CustomerDisplayScreen /></React.StrictMode> : <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AnnouncerProvider>
          <ToastProvider>
            <SessionProvider>
              <App />
            </SessionProvider>
          </ToastProvider>
        </AnnouncerProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>,
);
if(!displayOnly&&!receiptOnly)registerServiceWorker();
