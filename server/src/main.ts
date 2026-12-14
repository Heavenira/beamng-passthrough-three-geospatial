import { createServer } from 'node:http';

import { decodeGeometry, type BrowserToServerMessage } from '@beamng-passthrough/shared';
import express from 'express';
import { WebSocketServer, type RawData } from 'ws';

import { PLY_PATH, savePly } from './ply';

const port = Number(process.env.SERVER_PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(`invalid SERVER_PORT: ${JSON.stringify(process.env.SERVER_PORT)}`);
}

function handleGeometry(data: RawData) {
  const bytes = Array.isArray(data) ? Buffer.concat(data) : data instanceof ArrayBuffer ? Buffer.from(data) : data;
  // Copy into a fresh ArrayBuffer so it starts 8-byte aligned (Buffers share a pooled one).
  const buffer = new Uint8Array(bytes).buffer;
  try {
    const meshes = decodeGeometry(buffer);
    const vertices = meshes.reduce((n, m) => n + m.positions.length / 3, 0);
    const indices = meshes.reduce((n, m) => n + (m.indices?.length ?? 0), 0);
    console.log(
      `geometry: ${meshes.length} meshes, ${vertices} vertices, ${indices} indices, ${(buffer.byteLength / 1e6).toFixed(1)} MB`,
    );
    savePly(meshes).then(
      () => console.log(`saved ${PLY_PATH}`),
      error => console.warn('could not save PLY', error),
    );
  } catch (error) {
    console.warn('bad geometry frame', error);
  }
}

const app = express();
app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

const server = createServer(app);
// Geometry snapshots are large, so allow far more than ws's 100 MiB default.
const wss = new WebSocketServer({ server, maxPayload: 1024 ** 3 });

wss.on('connection', socket => {
  console.log('browser connected');

  socket.on('message', (data, isBinary) => {
    if (isBinary) {
      handleGeometry(data);
      return;
    }
    let message: BrowserToServerMessage;
    try {
      message = JSON.parse(data.toString());
    } catch {
      console.warn('ignoring non-JSON message');
      return;
    }
    switch (message.type) {
      case 'camera-pose':
        //console.log('camera pose', message);
        break;
      default:
        console.warn('unknown message', message);
    }
  });

  socket.on('close', () => console.log('browser disconnected'));
});

server.listen(port, '127.0.0.1', () => {
  console.log(`listening on http://127.0.0.1:${port}`);
});
