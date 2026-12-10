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
