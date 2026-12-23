import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const root = fileURLToPath(new URL('.', import.meta.url));
const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/**
 * Copies manifest.json into dist/, keeping its version in sync with
 * package.json so there is a single source of truth for the version.
 */
function manifestPlugin(): Plugin {
  return {
    name: 'pricepilot-manifest',
    buildStart() {
      this.addWatchFile(r('manifest.json'));
    },
    generateBundle() {
      const manifest = JSON.parse(readFileSync(r('manifest.json'), 'utf8'));
      const pkg = JSON.parse(readFileSync(r('package.json'), 'utf8'));
      manifest.version = pkg.version;
      this.emitFile({
        type: 'asset',
        fileName: 'manifest.json',
        source: JSON.stringify(manifest, null, 2),
      });
    },
  };
}

/**
 * Main build: popup page, side panel page and background service worker.
 * (Content scripts are built separately — see vite.content.config.ts —
 * because Chrome requires them to be single, non-module files.)
 */
export default defineConfig({
  root,
  // Read .env from the repo root. Only VITE_* (public) values reach the bundle.
  envDir: '..',
  plugins: [react(), tailwindcss(), manifestPlugin()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
    // Extension files load from local disk, not the network, so the ~920 KB
    // UI chunk (React, Recharts and sign-in) has no download cost.
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      // The shared package only defines things, so what a page doesn't use needn't be loaded.
      treeshake: { moduleSideEffects: (id) => !/packages[\\/]shared[\\/]src/.test(id) },
      input: {
        popup: r('popup.html'),
        sidepanel: r('sidepanel.html'),
        background: r('src/background/index.ts'),
      },
      output: {
        // The manifest refers to "background.js", so it needs a fixed name.
        entryFileNames: (chunk) =>
          chunk.name === 'background' ? 'background.js' : 'assets/[name]-[hash].js',
        // Kept apart, with the setting below, so the background worker can ask the local
        // price server about targets without also loading the side panel's screens.
        codeSplitting: { includeDependenciesRecursively: false, groups: [{ name: 'live', test: /packages[\/]shared[\/]src[\/]live/ }] },
      },
    },
  },
});
