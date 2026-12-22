import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Read .env from the repo root so the whole project shares one file.
  envDir: '..',
  server: { port: 5173 },
  // ~200 KB gzipped incl. Recharts. Revisit with route-level code splitting
  // if the dashboard grows (tracked in DEVELOPMENT_STATUS.md).
  build: { chunkSizeWarningLimit: 1000 },
});
