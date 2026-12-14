// Types only: no runtime code, so consumers should `import type` from here.

/** `[x, y, z]`. */
export type Vec3 = [number, number, number];

/** The browser's camera position in ECEF meters. */
export interface CameraPositionMessage {
  type: 'camera-position';
  position: Vec3;
}

/** Everything the browser can send to the server. */
export type BrowserToServerMessage = CameraPositionMessage;
