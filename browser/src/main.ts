import type { BrowserToServerMessage } from '@beamng-passthrough/shared';

import { GeoSpatialController } from './three-geospatial-controller';

const controller = new GeoSpatialController();

async function main() {
  //controller.rendering.setFPS(4);
  await controller.controls.capture();

  controller.rendering.onFrame(() => {
    if (!controller.camera.current) return;
    send({ type: 'camera-pose', ...controller.camera.getPose() });
  });
}

const socket = new WebSocket(`ws://127.0.0.1:${__SERVER_PORT__}`);

function send(message: BrowserToServerMessage) {
  // Skip frames while the socket is backed up, so a slow server can't build an unbounded queue.
  if (socket.readyState === WebSocket.OPEN && socket.bufferedAmount < 1e6) socket.send(JSON.stringify(message));
}

main();