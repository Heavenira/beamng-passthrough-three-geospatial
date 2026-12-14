// Code and types shared between `server` and `browser` (and, later, mirrored by `beamng`).

export * from './frame-format';
export * from './geometry-format';

/** `[x, y, z]`. */
export type Vec3 = [number, number, number];

/** The browser camera's pose, sent every frame. */
export interface CameraPoseMessage {
  type: 'camera-pose';
  /** ECEF meters. */
  position: Vec3;
  /** Euler angles in radians, applied in `rotationOrder`. */
  rotation: Vec3;
  /** Axis order of `rotation`, e.g. `"XYZ"`. */
  rotationOrder: string;
}

/** Everything the browser can send to the server. */
export type BrowserToServerMessage = CameraPoseMessage;
