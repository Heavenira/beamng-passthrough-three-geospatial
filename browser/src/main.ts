import { FRAMES_PATH, type BrowserToServerMessage } from '@beamng-passthrough/shared';

import { GeoSpatialController } from './three-geospatial-controller';

/** How long mesh tracking stays on before each geometry snapshot. */
const MESH_TRACKING_MS = 100;

const controller = new GeoSpatialController();

async function main() {
  controller.overlay.start(`ws://127.0.0.1:${__SERVER_PORT__}${FRAMES_PATH}`);
  //controller.rendering.setFPS(4);
  await controller.controls.capture();

  controller.rendering.onFrame(() => {
    if (!controller.camera.current) return;
    send({ type: 'camera-pose', ...controller.camera.getPose() });
  });

  let snapshotting = false;
  setInterval(async () => {
    // Skip while a snapshot is in progress or the previous one is still uploading, so large
    // frames can't pile up.
    if (snapshotting || socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > 0) return;
    snapshotting = true;
    try {
      // Only hook the renderer long enough to see a few frames' worth of meshes.
      controller.geometry.startMeshTracking();
      await new Promise(resolve => setTimeout(resolve, MESH_TRACKING_MS));
      controller.geometry.stopMeshTracking();

      const buffer = controller.geometry.getGeometryBuffer();
      if (buffer.byteLength <= 16) return; // header only: no meshes seen
      if (socket.readyState === WebSocket.OPEN) socket.send(buffer);
    } finally {
      controller.geometry.stopMeshTracking();
      snapshotting = false;
    }
  }, __GEOMETRY_INTERVAL_MS__);
}

const socket = new WebSocket(`ws://127.0.0.1:${__SERVER_PORT__}`);

function send(message: BrowserToServerMessage) {
  // Skip frames while the socket is backed up, so a slow server can't build an unbounded queue.
  if (socket.readyState === WebSocket.OPEN && socket.bufferedAmount < 1e6) socket.send(JSON.stringify(message));
}

main();