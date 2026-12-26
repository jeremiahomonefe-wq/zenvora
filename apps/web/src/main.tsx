import { applyTheme } from './lib/theme';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import AdminApp from './pages/Admin';
import './index.css';
const isAdmin = location.pathname.replace(/\/$/, '') === '/admin';
applyTheme();
createRoot(document.getElementById('root')!).render(<StrictMode>{isAdmin ? <AdminApp /> : <App />}</StrictMode>);
