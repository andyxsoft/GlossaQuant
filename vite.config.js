import { defineConfig } from 'vite';

const headers = {
  'Content-Security-Policy': [
    "default-src 'self'",
    "connect-src 'none'",
    "script-src 'self' 'unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
  ].join('; '),
};
const developerConnections = process.env.TRADING_DESKTOP_DEV === '1'
  ? 'connect-src ws://127.0.0.1:5174 ipc: http://ipc.localhost'
  : 'connect-src ws://127.0.0.1:*';

export default defineConfig({
  plugins: [{
    name: 'preload-workbench',
    apply: 'build',
    // Fetch and parse the entry during session restoration. Evaluation must
    // still wait for the correct screen's saved workspace preferences.
    transformIndexHtml(_html, { bundle }) {
      const main = Object.values(bundle ?? {}).find(chunk =>
        chunk.type === 'chunk' && chunk.facadeModuleId?.endsWith('/src/main.ts'));
      if (main) return [{ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: '', href: '/' + main.fileName } }];
    },
  }],
  server: {
    headers: {
      ...headers,
      // Vite uses a loopback WebSocket for hot reload. The desktop dev shell also needs native IPC.
      'Content-Security-Policy': headers['Content-Security-Policy'].replace(
        "connect-src 'none'", developerConnections,
      ),
    },
  },
  preview: { headers },
});
