import react from '@vitejs/plugin-react';
import { cpSync, createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const apiPort = Number(process.env.API_PORT || 3001);

/** The web build of the effect player (engine/tools/export_web.sh). Not committed; the studio says when it is missing. */
const PLAYER_BUILD = resolve(import.meta.dirname, '../../engine/build/web');

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.pck': 'application/octet-stream',
  '.png': 'image/png',
  '.json': 'application/json',
};

/**
 * Serves the player build under /player/ in development and copies it into dist/player/ on `vite build`.
 * A missing file answers 404 (never the app's index.html), which is how the studio finds out the build is missing.
 */
function playerBuild(): Plugin {
  let outDir = '';
  return {
    name: 'fx-player-build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use('/player', (req, res) => {
        const path = normalize(decodeURIComponent((req.url ?? '/').split('?')[0]!)).replace(/^([/\\])+/, '');
        const file = join(PLAYER_BUILD, path || 'player.html');
        if (!file.startsWith(PLAYER_BUILD) || !existsSync(file) || !statSync(file).isFile()) {
          res.statusCode = 404;
          res.setHeader('content-type', 'text/plain');
          res.end('Player build not found. Run npm run setup.');
          return;
        }
        res.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream');
        res.setHeader('content-length', String(statSync(file).size));
        res.setHeader('cache-control', 'no-cache');
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        createReadStream(file).pipe(res);
      });
    },
    closeBundle() {
      if (existsSync(PLAYER_BUILD) && outDir) cpSync(PLAYER_BUILD, join(outDir, 'player'), { recursive: true });
    },
  };
}

export default defineConfig({
  plugins: [react(), playerBuild()],
  server: {
    host: '127.0.0.1',
    port: Number(process.env.WEB_PORT || 5173),
    strictPort: true,
    proxy: { '/api': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: false } },
  },
  preview: {
    host: '127.0.0.1',
    proxy: { '/api': { target: `http://127.0.0.1:${apiPort}` } },
  },
});
