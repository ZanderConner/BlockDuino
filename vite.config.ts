/// <reference types="vitest/config" />
import { cpSync, createReadStream, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { prepareCompiler } from './scripts/prepare-compiler.mjs';

// Served at the root of https://blockduino.app (GitHub Pages, custom domain; ADR-0009).
// For a plain https://<user>.github.io/<repo>/ site, build with BASE_PATH=/<repo>/.
const base = process.env.BASE_PATH ?? '/';
const root = fileURLToPath(new URL('.', import.meta.url));

/**
 * Self-host everything (no third-party origins):
 *  - Blockly's media (sprites, sounds, cursors) is copied next to the app.
 *  - 404.html sends unknown paths back to the app shell, keeping the URL
 *    fragment (share links live there). Pages has no SPA routing.
 */
function staticAssets(): Plugin {
  return {
    name: 'blockduino-static-assets',
    apply: 'build',
    closeBundle() {
      const out = resolve(root, 'dist');
      if (!existsSync(out)) mkdirSync(out, { recursive: true });
      cpSync(resolve(root, 'node_modules/blockly/media'), resolve(out, 'blockly-media'), {
        recursive: true,
      });
      writeFileSync(resolve(out, '404.html'), notFoundPage(base));
      writeFileSync(resolve(out, '.nojekyll'), '');
    },
  };
}

function notFoundPage(basePath: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'">
<title>BlockDuino</title>
<script src="${basePath}redirect.js"></script>
<noscript><meta http-equiv="refresh" content="0; url=${basePath}"></noscript>
</head>
<body><a href="${basePath}">Open BlockDuino</a></body>
</html>
`;
}

/**
 * Copy the pruned compiler into public/avr/ before dev or build (fast when it
 * is already there for this package version). Vite then serves/copies it.
 */
function compilerAssets(): Plugin {
  return {
    name: 'blockduino-compiler-assets',
    config() {
      prepareCompiler();
    },
  };
}

/** In dev, serve Blockly media from node_modules at the same URL as in prod. */
function devBlocklyMedia(): Plugin {
  return {
    name: 'blockduino-dev-blockly-media',
    apply: 'serve',
    configureServer(server) {
      const mediaDir = resolve(root, 'node_modules/blockly/media');
      server.middlewares.use(`${base}blockly-media/`, (req, res, next) => {
        const file = resolve(mediaDir, (req.url ?? '').replace(/^\/+|\?.*$/g, ''));
        if (!file.startsWith(mediaDir) || !existsSync(file)) return next();
        createReadStream(file).pipe(res);
      });
    },
  };
}

export default defineConfig({
  base,
  // Like GitHub Pages: no SPA fallback, unknown paths get 404.html.
  appType: 'mpa',
  plugins: [compilerAssets(), staticAssets(), devBlocklyMedia()],
  build: {
    target: 'es2022',
    sourcemap: true,
    chunkSizeWarningLimit: 4096,
    rollupOptions: {
      input: { index: resolve(root, 'index.html'), sw: resolve(root, 'src/sw.ts') },
      // The service worker must keep a fixed name at the site root.
      output: { entryFileNames: (chunk) => (chunk.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js') },
    },
  },
  worker: { format: 'es' },
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts'],
    environment: 'node',
  },
});
