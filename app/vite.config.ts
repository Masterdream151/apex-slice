import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { defineConfig, Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

/**
 * The modelling kernel is a WebAssembly file next to its JavaScript loader. We want it embedded
 * once, as text, and handed to the loader directly, so the page never has to fetch anything.
 */
const embedKernel = (): Plugin => ({
  name: 'embed-kernel',
  enforce: 'pre',
  async resolveId(id, from) { if (!id.endsWith('.wasm?base64')) return null; const r = await this.resolve(id.replace('?base64', ''), from, { skipSelf: true }); return r ? `\0${r.id}.base64` : null; },
  load(id) { return id.endsWith('.wasm.base64') ? `export default ${JSON.stringify(readFileSync(id.slice(1, -7)).toString('base64'))}` : null; },
  transform(code, id) { return id.endsWith('manifold.js') ? code.replace('new URL("manifold.wasm",import.meta.url).href', '"manifold.wasm"').replace('await import("node:module")', '{}') : null; },
});

// `vite build` produces one self-contained index.html: the workers, the kernel, fonts and the
// sample meshes are inlined, so the file also works offline when opened with a double-click.
// `vite build --mode site` makes the same program for apexslice.com as a small page with files next
// to it: fonts, the modelling kernel and the sample boat are then fetched when they are needed.
const apart = (): Plugin => ({
  name: 'files-apart', enforce: 'pre',
  async resolveId(id, from) { if (!id.endsWith('.woff?inline')) return null; return this.resolve(id.replace('?inline', '?url'), from, { skipSelf: true }); },
});
export default defineConfig(({ mode }) => mode === 'site' ? {
  base: './',
  plugins: [react(), tailwindcss(), apart()],
  worker: { format: 'iife', plugins: () => [embedKernel()] },
  build: { outDir: 'dist-site', target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 20_000, rolldownOptions: { output: { entryFileNames: 'assets/apexslice-[hash].js', chunkFileNames: 'assets/apexslice-[name]-[hash].js', assetFileNames: 'assets/[name]-[hash][extname]' } } },
} : {
  base: './',
  plugins: [react(), tailwindcss(), viteSingleFile({ removeViteModuleLoader: true })],
  // A classic (not module) worker: browsers refuse module workers on pages opened straight from disk.
  worker: { format: 'iife', plugins: () => [embedKernel()] },
  build: { target: 'es2022', assetsInlineLimit: 100_000_000, chunkSizeWarningLimit: 20_000, cssCodeSplit: false },
});
