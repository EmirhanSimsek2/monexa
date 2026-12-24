import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/** The local Worker (`npm run dev:worker`), so development never touches live data. Set `MONEXA_API` to use another one. */
const apiTarget = process.env.MONEXA_API ?? 'http://127.0.0.1:8787';

export default defineConfig({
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
