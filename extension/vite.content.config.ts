import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

/**
 * Content-script build. Chrome injects content scripts as classic scripts,
 * so this bundles everything into one self-contained IIFE file with no
 * imports. Runs after the main build and must not wipe dist/.
 */
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  publicDir: false,
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    sourcemap: true,
    lib: {
      entry: fileURLToPath(new URL('src/content/index.ts', import.meta.url)),
      formats: ['iife'],
      name: 'PricePilotContent',
      fileName: () => 'content.js',
    },
  },
});
