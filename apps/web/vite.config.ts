/// <reference types="vitest/config" />
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { publicUrlPlugin } from './vite.public-url';
import { precompressPlugin } from './vite.precompress';
import { staticTextPlugin } from './vite.static-text';
import { sizeReportPlugin } from './vite.size-report';

/** /theme-init.js is a public file (no hash in its name) and is cached for hours: a content hash in the URL makes a deploy reach browsers at once. */
function bootScriptHash(): Plugin {
  const v = () => createHash('sha256').update(readFileSync('public/theme-init.js')).digest('hex').slice(0, 10);
  return { name: 'davrabox-boot-script-hash', transformIndexHtml: { order: 'pre', handler: (html) => html.replace('src="/theme-init.js"', `src="/theme-init.js?v=${v()}"`) } };
}

/** Excalidraw ships no Uzbek and takes no texts from outside: one language of its list, unused here, is served as ours (board-lang.ts). */
function excalidrawUzbek(): Plugin {
  let used = false;
  return {
    name: 'sammeet-excalidraw-uzbek',
    apply: 'build',
    enforce: 'pre',
    load(id) {
      if (!/@excalidraw[\\/]excalidraw[\\/]dist[\\/]prod[\\/]locales[\\/]oc-FR-[^\\/]+\.js$/.test(id)) return null;
      used = true;
      return `export * from ${JSON.stringify(fileURLToPath(new URL('./src/call/board/excalidraw-uz.ts', import.meta.url)))};`;
    },
    buildEnd(err) {
      if (!err && !used) this.error('Excalidraw’s oc-FR texts were not found: the whiteboard would be in Occitan for Uzbek users');
    },
  };
}

// Served behind the Caddy HTTPS front (one origin for web, /api, /auth and /livekit).
export default defineConfig(({ mode }) => ({
  plugins: [react(), excalidrawUzbek(), bootScriptHash(), publicUrlPlugin(process.env.VITE_PUBLIC_URL ?? loadEnv(mode, process.cwd(), 'VITE_').VITE_PUBLIC_URL), staticTextPlugin(), sizeReportPlugin(), precompressPlugin()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    // Caddy forwards the original Host; allow the LAN names it is reached by.
    allowedHosts: true,
    hmr: { clientPort: 8443, protocol: 'wss' },
  },
  // `vite preview` serves the production build behind the same Caddy front (faster than the dev server's module-by-module loading).
  preview: { host: '0.0.0.0', port: 5173, strictPort: true, allowedHosts: true },
  build: { sourcemap: false },
  // Tests read every language synchronously: load Russian and English up front (the app loads them on demand).
  test: { setupFiles: ['./src/test-setup.ts'] },
}));
