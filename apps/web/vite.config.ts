import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// Dev: run `vercel dev` (port 3000) for the API; Vite proxies /api to it.
export default defineConfig({ plugins: [react()], server: { proxy: { '/api': 'http://localhost:3000' } } });
