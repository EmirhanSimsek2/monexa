import { execFileSync } from 'node:child_process';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/** The local Worker (`npm run dev:worker`), so development never touches live data. Set `MONEXA_API` to use another one. */
const apiTarget = process.env.MONEXA_API ?? 'http://127.0.0.1:8787';

/**
 * What the More tab shows. The last number is the count of commits, so every release gets a higher one without anyone
 * writing it down.
 */
function readVersion(): string {
  try {
    const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return `1.${git('rev-list', '--count', 'HEAD')} (${git('rev-parse', '--short=7', 'HEAD')})`;
  } catch {
    return '1.0'; // built without git
  }
}

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(readVersion()),
    __BUILD_DATE__: JSON.stringify(new Date().toISOString()),
  },
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: true,
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyReq, req) => {
            // The Worker only accepts writes from its own origin. Pages of other sites keep theirs and stay refused.
            if (req.headers.origin === `http://${req.headers.host}`) proxyReq.setHeader('Origin', apiTarget);
          });
        },
      },
    },
  },
});
