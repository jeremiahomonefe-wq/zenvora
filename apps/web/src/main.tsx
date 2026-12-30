import { applyTheme } from './lib/theme';
import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
const AdminApp = lazy(() => import('./pages/Admin'));
import './index.css';
const isAdmin = location.pathname.replace(/\/$/, '') === '/admin';
applyTheme();
// Errors only, with no user data. Off unless VITE_SENTRY_DSN is set.
const dsn = (import.meta as any).env.VITE_SENTRY_DSN as string | undefined;
if (dsn) import('@sentry/browser').then((S) => S.init({ dsn, sendDefaultPii: false, tracesSampleRate: 0, beforeSend: (e) => { delete e.request?.headers; delete e.request?.query_string; if (e.request?.url) e.request.url = e.request.url.split(/[?#]/)[0]; return e; }, beforeBreadcrumb: () => null }));
createRoot(document.getElementById('root')!).render(<StrictMode><Suspense fallback={null}>{isAdmin ? <AdminApp /> : <App />}</Suspense></StrictMode>);
