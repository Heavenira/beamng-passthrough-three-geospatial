import { createServer } from 'node:http';

import type { BrowserToServerMessage } from '@beamng-passthrough/shared';
import express from 'express';
import { WebSocketServer } from 'ws';

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(`invalid PORT: ${JSON.stringify(process.env.PORT)}`);
}

const app = express();
app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

const server = createServer(app);
const wss = new WebSocketServer({ server });

wss.on('connection', socket => {
  console.log('[server] browser connected');

  socket.on('message', data => {
    let message: BrowserToServerMessage;
    try {
      message = JSON.parse(data.toString());
    } catch {
      console.warn('[server] ignoring non-JSON message');
      return;
    }
    switch (message.type) {
      case 'camera-position':
        console.log('[server] camera position', message.position);
        break;
      default:
        console.warn('[server] unknown message', message);
    }
  });

  socket.on('close', () => console.log('[server] browser disconnected'));
});

server.listen(port, '127.0.0.1', () => {
  console.log(`[server] listening on http://127.0.0.1:${port}`);
});
