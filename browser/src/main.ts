import type { BrowserToServerMessage } from '@beamng-passthrough/shared';

import { GeoSpatialController } from './three-geospatial-controller';

const controller = new GeoSpatialController();

async function main() {
  controller.rendering.setFPS(4);
  await controller.controls.capture();
  const pos = controller.camera.getPosition();
  console.log(pos);

  setInterval(() => {
    try {
      send({ type: 'camera-position', position: controller.camera.getPosition() });
    } catch (error) {
      console.warn('could not send camera position', error);
    }
  }, 5000);
}

const socket = new WebSocket(`ws://127.0.0.1:${__SERVER_PORT__}`);

function send(message: BrowserToServerMessage) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

main();