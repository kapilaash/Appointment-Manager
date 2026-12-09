import React from 'react';
import ReactDOM from 'react-dom/client';
import { Provider } from 'react-redux';
import { store } from './app/store';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ToastProvider } from './components/ui/Toast';
import { installChunkRecovery } from './observability/chunkRecovery';
import { initErrorReporting } from './observability/errorReporting';
import { startPwa } from './lib/pwa';
// Self-hosted variable font: one file covers every weight; only needed scripts are downloaded.
import '@fontsource-variable/inter/wght.css';
import './styles/globals.css';

installChunkRecovery();
startPwa();
void initErrorReporting();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <Provider store={store}>
        {/* Public pages (booking status, registration) use confirmations too. */}
        <ToastProvider>
          <App />
        </ToastProvider>
      </Provider>
    </ErrorBoundary>
  </React.StrictMode>,
);
