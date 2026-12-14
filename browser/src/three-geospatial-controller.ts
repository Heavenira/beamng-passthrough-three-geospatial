// https://takram-design-engineering.github.io/three-geospatial/?path=/story/clouds-3d-tiles-renderer-integration--fuji
// Paste into the DevTools console (re-runnable). Builds a `GeoSpatialController` whose methods are grouped
// into `.camera`, `.controls`, `.geometry`, `.rendering` and `.overlay`, e.g. `controller.camera.getPosition()`.
// Constructing it does NOT hook anything, move the camera or throttle rendering: nothing happens until you
// call a method.
//
// Typical session, once the story has loaded:
//   await geoSpatialController.camera.capture()     // finds the camera -> geoSpatialController.camera.current
//   await geoSpatialController.controls.setCollision(false) // camera passes through terrain/buildings (true restores)
//   geoSpatialController.geometry.startMeshTracking()       // start recording meshes as they render
//   ... wait for tiles to load ...
//   geoSpatialController.geometry.printOBJ()                // then: copy(geoSpatialController.geometry.objResult)

import type { GlobeControls } from '3d-tiles-renderer/three';
import type { Mesh, PerspectiveCamera } from 'three';
import { decodeFrame, encodeGeometry, type DecodedFrame, type MeshData, type Vec3 } from '@beamng-passthrough/shared';

/** A camera's position (ECEF meters) and Euler rotation (radians, applied in `rotationOrder`). */
export interface CameraPose {
  position: Vec3;
  rotation: Vec3;
  rotationOrder: string;
}

/** The story's window, with the originals saved by {@link RenderingController.setFPS}. */
type StoryWindow = Window &
  typeof globalThis & {
    __rafOrig?: typeof requestAnimationFrame;
    __cafOrig?: typeof cancelAnimationFrame;
  };

/** The state kept per throttled `requestAnimationFrame` request. */
interface PendingFrame {
  timeout?: number;
  raf?: number;
}

export interface BuildOBJOptions {
  /** ECEF meters (`matrixWorld` applied) vs. local-space positions. Defaults to `true`. */
  world?: boolean;
  /** Include triangle faces; `false` = vertices only. Defaults to `true`. */
  faces?: boolean;
  /**
   * Subtracted from every vertex, e.g. `geoSpatialController.camera.getPosition()` to center on the camera.
   * Defaults to `[0, 0, 0]`.
   */
  origin?: Vec3;
  /** See {@link GeometryController.getMeshes}. Defaults to `300`. */
  maxAgeMs?: number;
  /** Decimal places per coordinate (3 = millimeters). Defaults to `3`. */
  precision?: number;
}

/**
 * Storybook's shell runs the story in an iframe; returns that iframe's window if present,
 * otherwise the current window (when you're already on `iframe.html`).
 */
function findStoryWindow(): StoryWindow {
  const iframe = document.querySelector<HTMLIFrameElement>('#storybook-preview-iframe');
  return (iframe?.contentWindow ?? window) as StoryWindow;
}

/** Finding and moving the scene's camera. */
export class CameraController {
  /**
   * The camera found by {@link CameraController.capture}.
   */
  current: PerspectiveCamera | undefined;

  constructor(private readonly storyWindow: StoryWindow) {}

  /**
   * Finds the scene's perspective camera and stores it in `geoSpatialController.camera.current`.
   *
   * three.js isn't global, so this temporarily installs a getter on `Object.prototype`:
   * the renderer reads `camera.isArrayCamera` every frame, which cameras don't define,
   * so the read falls through to the getter, which records `this`. The getter is removed
   * again as soon as the camera is found (or on timeout).
   *
   * @param timeoutMs How long to wait for the renderer to touch the camera.
   * @returns The camera, or `undefined` on timeout.
   */
  async capture(timeoutMs = 10000): Promise<PerspectiveCamera | undefined> {
    const w = this.storyWindow;
    const name = 'isArrayCamera';
    let found: PerspectiveCamera | undefined;
    delete (w.Object.prototype as any)[name];
    Object.defineProperty(w.Object.prototype, name, {
      configurable: true,
      get(this: any) {
        if (this && this.isPerspectiveCamera) found = this;
        return undefined;
      },
      set(this: any, v: unknown) {
        Object.defineProperty(this, name, { value: v, writable: true, configurable: true, enumerable: true });
      },
    });
    for (let waited = 0; waited < timeoutMs && !found; waited += 100) await new Promise(r => setTimeout(r, 100));
    delete (w.Object.prototype as any)[name];
    if (!found) {
      console.warn('camera not captured. Is the tab visible and the story rendering?');
      return undefined;
    }
    this.current = found;
    return found;
  }

  /**
   * @throws {Error} If {@link CameraController.capture} hasn't succeeded yet.
   */
  #requireCam(): PerspectiveCamera {
    if (!this.current) throw new Error('no camera yet: run `await geoSpatialController.camera.capture()` first');
    return this.current;
  }

  /**
   * Camera position in ECEF meters (distance from Earth's center along each axis).
   * @returns `[x, y, z]`
   */
  getPosition(): Vec3 {
    return this.#requireCam().position.toArray();
  }

  /**
   * Camera rotation as Euler angles.
   * @returns `[x, y, z]` in radians
   */
  getRotation(): Vec3 {
    const r = this.#requireCam().rotation;
    return [r.x, r.y, r.z];
  }

  /**
   * Axis order the Euler angles from {@link CameraController.getRotation} are applied in.
   * @returns e.g. `"XYZ"`
   */
  getRotationOrder(): string {
    return this.#requireCam().rotation.order;
  }

  /**
   * Position, rotation and rotation order read together from the same camera state, so they
   * always belong to the same frame.
   */
  getPose(): CameraPose {
    const cam = this.#requireCam();
    const r = cam.rotation;
    return { position: cam.position.toArray(), rotation: [r.x, r.y, r.z], rotationOrder: r.order };
  }

  /**
   * Moves the camera. Accepts either `setPosition(x, y, z)` or `setPosition([x, y, z])`.
   * @param args ECEF meters
   * @returns The new position.
   */
  setPosition(...args: Vec3 | [Vec3]): Vec3 {
    const [x, y, z] = Array.isArray(args[0]) ? args[0] : (args as Vec3);
    this.#requireCam().position.set(x, y, z);
    return this.getPosition();
  }

  /**
   * Rotates the camera. Accepts `setRotation(x, y, z[, order])` or `setRotation([x, y, z][, order])`.
   * @param args Radians, then an optional axis order such as `"XYZ"` (defaults to the camera's
   *   current order).
   * @returns The new rotation, in radians.
   */
  setRotation(...args: [...Vec3, order?: string] | [Vec3, order?: string]): Vec3 {
    const cam = this.#requireCam();
    const [x, y, z] = (Array.isArray(args[0]) ? args[0] : args) as Vec3;
    const order = ((Array.isArray(args[0]) ? args[1] : args[3]) ?? cam.rotation.order) as typeof cam.rotation.order;
    cam.rotation.set(x, y, z, order);
    return this.getRotation();
  }
}

/** The story's `GlobeControls`, and camera collision. */
export class ControlsController {
  /**
   * The story's `GlobeControls` (3d-tiles-renderer), found by {@link ControlsController.capture}.
   */
  current: GlobeControls | undefined;

  constructor(
    private readonly storyWindow: StoryWindow,
    private readonly camera: CameraController,
  ) {}

  /**
   * Finds the story's `GlobeControls` and stores it in `geoSpatialController.controls.current`.
   *
   * The controls aren't exposed globally, but they inherit `dispatchEvent` from three's
   * `EventDispatcher`, which the camera also inherits from. So this finds that prototype via
   * the camera, temporarily wraps `dispatchEvent` to record any `this.isEnvironmentControls`,
   * then fires a synthetic click on the canvas, since the controls only dispatch events on
   * interaction. Side effects: that click makes the story run its one-time "start" handler
   * (which turns `adjustHeight` on), and it may nudge the camera very slightly. The wrapper is
   * removed again afterwards. Needs the camera; captures it first if `geoSpatialController.camera.current` isn't set.
   *
   * @param timeoutMs How long to wait for the controls to dispatch an event.
   * @returns The controls, or `undefined` on timeout.
   */
  async capture(timeoutMs = 5000): Promise<GlobeControls | undefined> {
    const cam = this.camera.current ?? (await this.camera.capture());
    if (!cam) return undefined;
    const w = this.storyWindow;

    let proto: any = cam;
    while (proto && !Object.hasOwn(proto, 'dispatchEvent')) proto = Object.getPrototypeOf(proto);
    if (!proto) {
      console.warn('could not find EventDispatcher.prototype from the camera');
      return undefined;
    }
    const original = proto.dispatchEvent;
    let found: GlobeControls | undefined;
    proto.dispatchEvent = function (this: any, event: unknown) {
      if (this && this.isEnvironmentControls) found = this;
      return original.call(this, event);
    };

    const canvas = w.document.querySelector('canvas')!;
    const pointer = (type: string, buttons: number) =>
      new w.PointerEvent(type, { bubbles: true, pointerId: 1, pointerType: 'mouse', clientX: 300, clientY: 300, button: 0, buttons });
    try {
      canvas.dispatchEvent(pointer('pointerdown', 1));
      await new Promise(r => setTimeout(r, 200));
      canvas.dispatchEvent(pointer('pointerup', 0));
      for (let waited = 0; waited < timeoutMs && !found; waited += 100) await new Promise(r => setTimeout(r, 100));
    } finally {
      proto.dispatchEvent = original;
    }
    if (!found) {
      console.warn('controls not captured. Try clicking or dragging the globe, then run captureControls again.');
      return undefined;
    }
    this.current = found;
    return found;
  }

  /**
   * Turns the camera's collision with the environment on or off. The controls' `adjustHeight`
   * casts a ray down from the camera each frame and pushes the camera back up whenever it is
   * within `cameraRadius` of the tiles; with it off the camera passes straight through.
   * Captures the controls first if needed (see {@link ControlsController.capture}).
   *
   * @param enabled `false` to pass through terrain/buildings, `true` to restore collisions.
   * @returns The resulting `adjustHeight`, or `undefined` if the controls couldn't be found.
   */
  async setCollision(enabled: boolean): Promise<boolean | undefined> {
    const controls = this.current ?? (await this.capture());
    if (!controls) return undefined;
    controls.adjustHeight = !!enabled; // set after capture: capture's click triggers the story turning it on
    console.log(`camera collision ${controls.adjustHeight ? 'ON' : 'OFF'}`);
    return controls.adjustHeight;
  }
}

/** Reading the geometry the renderer draws. */
export class GeometryController {
  /**
   * Meshes recorded by {@link GeometryController.startMeshTracking}, mapped to the `performance.now()`
   * of the last time the renderer visited them.
   */
  meshSeen: Map<Mesh, number> | undefined;

  /**
   * The OBJ text produced by the last {@link GeometryController.printOBJ} call.
   */
  objResult: string | undefined;

  constructor(private readonly storyWindow: StoryWindow) {}

  /**
   * Starts recording meshes as the renderer draws them. For every visible mesh the renderer
   * reads `object.isSprite`, which meshes don't define, so the read falls through to a getter
   * on `Object.prototype` that records `this`. Stays installed until {@link GeometryController.stopMeshTracking}.
   */
  startMeshTracking(): void {
    const w = this.storyWindow;
    const meshSeen = (this.meshSeen = new Map<Mesh, number>());
    delete (w.Object.prototype as any).isSprite;
    Object.defineProperty(w.Object.prototype, 'isSprite', {
      configurable: true,
      get(this: any) {
        if (this && this.isMesh) meshSeen.set(this, performance.now());
        return undefined;
      },
      set(this: any, v: unknown) {
        Object.defineProperty(this, 'isSprite', { value: v, writable: true, configurable: true, enumerable: true });
      },
    });
    console.log('mesh tracking started. Give it a moment to see a few frames.');
  }

  /**
   * Removes the hook installed by {@link GeometryController.startMeshTracking}. Already-recorded meshes are kept.
   */
  stopMeshTracking(): void {
    delete (this.storyWindow.Object.prototype as any).isSprite;
  }

  /**
   * Meshes drawn in the most recent rendered frame. "Current" is measured against the newest
   * recorded visit, not the wall clock, so it works at any frame rate (including after
   * `geoSpatialController.rendering.setFPS(1)`).
   * @param maxAgeMs Visits within this many ms of the newest visit count as the same frame.
   * @throws {Error} If {@link GeometryController.startMeshTracking} hasn't been called.
   */
  getMeshes(maxAgeMs = 300): Mesh[] {
    if (!this.meshSeen) throw new Error('not tracking meshes yet: run `geoSpatialController.geometry.startMeshTracking()` first');
    let newest = -Infinity;
    for (const seen of this.meshSeen.values()) newest = Math.max(newest, seen);
    const meshes: Mesh[] = [];
    for (const [mesh, seen] of this.meshSeen) {
      if (newest - seen > maxAgeMs) this.meshSeen.delete(mesh); // not drawn in the latest frame: unloaded
      else if (mesh.geometry?.attributes?.position) meshes.push(mesh);
    }
    return meshes;
  }

  /**
   * XYZ vertex positions of every currently drawn mesh, packed into one array.
   * @param options.world `true`: ECEF meters (each mesh's `matrixWorld` applied). `false`: each
   *   mesh's local-space positions. Defaults to `true`.
   * @param options.maxAgeMs See {@link GeometryController.getMeshes}.
   * @returns `[x, y, z, x, y, z, ...]`. Float64 because ECEF values are ~6e6 m and float32 would
   *   lose about half a meter.
   */
  getVertices({ world = true, maxAgeMs = 300 }: { world?: boolean; maxAgeMs?: number } = {}): Float64Array {
    const meshes = this.getMeshes(maxAgeMs);
    let total = 0;
    for (const m of meshes) total += m.geometry.attributes.position.count;
    const out = new Float64Array(total * 3);
    let o = 0;
    for (const m of meshes) {
      const pos = m.geometry.attributes.position; // getX/Y/Z handle interleaved + normalized/quantized data
      if (world) m.updateWorldMatrix(true, false);
      const e = m.matrixWorld.elements; // doubles, so ECEF precision is preserved
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        if (world) {
          out[o++] = e[0] * x + e[4] * y + e[8] * z + e[12];
          out[o++] = e[1] * x + e[5] * y + e[9] * z + e[13];
          out[o++] = e[2] * x + e[6] * y + e[10] * z + e[14];
        } else {
          out[o++] = x;
          out[o++] = y;
          out[o++] = z;
        }
      }
    }
    return out;
  }

  /**
   * Every currently drawn mesh packed into one binary buffer, ready to send over a WebSocket:
   * world-space ECEF positions as `f64` plus triangle indices. The layout is documented in
   * `shared/src/geometry-format.ts`.
   * @param maxAgeMs See {@link GeometryController.getMeshes}.
   * @throws {Error} If {@link GeometryController.startMeshTracking} hasn't been called.
   */
  getGeometryBuffer(maxAgeMs = 300): ArrayBuffer {
    const data: MeshData[] = this.getMeshes(maxAgeMs).map(mesh => {
      mesh.updateWorldMatrix(true, false);
      const e = mesh.matrixWorld.elements;
      const pos = mesh.geometry.attributes.position;
      const positions = new Float64Array(pos.count * 3);
      for (let i = 0, o = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        positions[o++] = e[0] * x + e[4] * y + e[8] * z + e[12];
        positions[o++] = e[1] * x + e[5] * y + e[9] * z + e[13];
        positions[o++] = e[2] * x + e[6] * y + e[10] * z + e[14];
      }
      const index = mesh.geometry.index;
      return { positions, indices: index ? new Uint32Array(index.array) : undefined };
    });
    return encodeGeometry(data);
  }

  /**
   * Logs one line: how many meshes are currently drawn and their total vertex count.
   */
  getVertexSummary(): void {
    const meshes = this.getMeshes();
    console.log(`${meshes.length} meshes, ${meshes.reduce((n, m) => n + m.geometry.attributes.position.count, 0)} vertices`);
  }

  /**
   * Builds a Wavefront OBJ of every currently drawn mesh: one `o` object per mesh, `v` lines for
   * vertices and (optionally) `f` lines for triangles. Returned as chunks because a full scene
   * is tens of MB of text.
   * @param options See {@link BuildOBJOptions}.
   * @returns The OBJ text; `chunks.join('')` gives the whole file.
   */
  buildOBJ({ world = true, faces = true, origin = [0, 0, 0], maxAgeMs = 300, precision = 3 }: BuildOBJOptions = {}): string[] {
    const meshes = this.getMeshes(maxAgeMs);
    const chunks = [`# exported from three-geospatial story, ${meshes.length} meshes\n`];
    let base = 1; // OBJ indices are 1-based and global across objects
    meshes.forEach((m, mi) => {
      const pos = m.geometry.attributes.position;
      if (world) m.updateWorldMatrix(true, false);
      const e = m.matrixWorld.elements;
      let lines = `o mesh_${mi}${m.name ? '_' + m.name.replace(/\s+/g, '_') : ''}\n`;
      for (let i = 0; i < pos.count; i++) {
        let x = pos.getX(i);
        let y = pos.getY(i);
        let z = pos.getZ(i);
        if (world) {
          const wx = e[0] * x + e[4] * y + e[8] * z + e[12];
          const wy = e[1] * x + e[5] * y + e[9] * z + e[13];
          const wz = e[2] * x + e[6] * y + e[10] * z + e[14];
          x = wx;
          y = wy;
          z = wz;
        }
        lines += `v ${(x - origin[0]).toFixed(precision)} ${(y - origin[1]).toFixed(precision)} ${(z - origin[2]).toFixed(precision)}\n`;
        if (lines.length > 1e6) {
          chunks.push(lines);
          lines = '';
        }
      }
      if (faces) {
        const idx = m.geometry.index;
        const n = idx ? idx.count : pos.count;
        for (let i = 0; i + 2 < n; i += 3) {
          const a = base + (idx ? idx.getX(i) : i);
          const b = base + (idx ? idx.getX(i + 1) : i + 1);
          const c = base + (idx ? idx.getX(i + 2) : i + 2);
          lines += `f ${a} ${b} ${c}\n`;
          if (lines.length > 1e6) {
            chunks.push(lines);
            lines = '';
          }
        }
      }
      chunks.push(lines);
      base += pos.count;
    });
    return chunks;
  }

  /**
   * Logs `N meshes, V vertices`, a size line, then `{ objResult: "<the OBJ text>" }`.
   * The string is also stored in `geoSpatialController.geometry.objResult`. A full scene is ~25-40 MB, which DevTools can
   * struggle to render; if it doesn't show, run `copy(geoSpatialController.geometry.objResult)`, or shrink the output with
   * `{ origin: geoSpatialController.camera.getPosition(), precision: 1 }` or `{ faces: false }`.
   * @param options Same options as {@link GeometryController.buildOBJ}.
   */
  printOBJ(options: BuildOBJOptions = {}): void {
    const meshes = this.getMeshes(options.maxAgeMs);
    if (!meshes.length) {
      return console.warn('no meshes found, so the OBJ would be empty. Wait for tiles to load and the page to render a frame.');
    }
    console.log(`${meshes.length} meshes, ${meshes.reduce((n, m) => n + m.geometry.attributes.position.count, 0)} vertices`);
    const objResult = (this.objResult = this.buildOBJ(options).join(''));
    console.log(`OBJ is ${(objResult.length / 1e6).toFixed(1)} MB, also stored in geoSpatialController.geometry.objResult. Run copy(geoSpatialController.geometry.objResult) to put it on your clipboard.`);
    console.log({ objResult });
  }
}

/** Render loop control. */
export class RenderingController {
  constructor(private readonly storyWindow: StoryWindow) {}

  /**
   * Calls `callback` once per rendered frame. It runs on the story window's
   * `requestAnimationFrame`, so it follows {@link RenderingController.setFPS} throttling and
   * pauses while the tab is hidden. It runs alongside the story's own frame callbacks, so it can
   * read state that is one frame behind.
   * @returns A function that stops the callbacks.
   */
  onFrame(callback: (timestamp: number) => void): () => void {
    const w = this.storyWindow;
    let stopped = false;
    const loop = (timestamp: number) => {
      if (stopped) return;
      callback(timestamp);
      w.requestAnimationFrame(loop); // looked up each frame so a later setFPS patch applies
    };
    w.requestAnimationFrame(loop);
    return () => {
      stopped = true;
    };
  }

  /**
   * Throttles the story's render loop. Patches `requestAnimationFrame` in the story's window so
   * every frame callback (react-three-fiber's loop, 3D tile updates, etc.) runs at most `fps`
   * times per second; callbacks requested in the same frame stay batched together.
   * @param fps Target frames per second, e.g. `1`. Pass `0` to restore normal rendering.
   */
  setFPS(fps: number): void {
    const w = this.storyWindow;
    w.__rafOrig ??= w.requestAnimationFrame;
    w.__cafOrig ??= w.cancelAnimationFrame;

    if (!fps) {
      w.requestAnimationFrame = w.__rafOrig;
      w.cancelAnimationFrame = w.__cafOrig;
      return console.log('requestAnimationFrame restored');
    }

    const interval = 1000 / fps;
    let last = 0; // time the last frame fired
    let nextId = 0;
    const pending = new Map<number, PendingFrame>(); // our id -> { timeout, raf }

    w.requestAnimationFrame = (cb: FrameRequestCallback) => {
      const id = ++nextId;
      const entry: PendingFrame = {};
      pending.set(id, entry);
      entry.timeout = w.setTimeout(
        () => {
          entry.raf = w.__rafOrig!.call(w, ts => {
            pending.delete(id);
            last = performance.now();
            cb(ts);
          });
        },
        Math.max(0, last + interval - performance.now()),
      );
      return id;
    };

    w.cancelAnimationFrame = (id: number) => {
      const entry = pending.get(id);
      if (!entry) return w.__cafOrig!.call(w, id); // id from before we patched
      w.clearTimeout(entry.timeout);
      if (entry.raf !== undefined) w.__cafOrig!.call(w, entry.raf);
      pending.delete(id);
    };

    console.log(`throttled to ${fps} fps. geoSpatialController.rendering.setFPS(0) to restore`);
  }
}

/**
 * Draws the frames the server streams (screenshots of BeamNG) over the story. The pixels arrive on
 * a dedicated WebSocket as raw RGBA, are kept only if newer than what's on screen, and are
 * painted once per rendered frame onto a `<canvas>` that covers the page and ignores the mouse.
 */
export class OverlayController {
  /** Updated once a second while running. */
  readonly stats = { receivedFps: 0, drawnFps: 0, megabytesPerSecond: 0 };

  #canvas: HTMLCanvasElement | undefined;
  #socket: WebSocket | undefined;
  #pending: DecodedFrame | undefined;
  #running = false;
  #stopDrawing: (() => void) | undefined;
  #statsTimer: ReturnType<typeof setInterval> | undefined;
  #received = 0;
  #drawn = 0;
  #bytes = 0;

  constructor(
    private readonly storyWindow: StoryWindow,
    private readonly rendering: RenderingController,
  ) {}

  /**
   * Connects to the server's frame socket and starts drawing. Reconnects if the connection drops.
   * @param url e.g. `ws://127.0.0.1:3000/frames`
   */
  start(url: string): void {
    if (this.#running) return;
    this.#running = true;
    this.#canvas ??= this.#createCanvas();
    this.#connect(url);
    this.#stopDrawing = this.rendering.onFrame(() => this.#draw());
    this.#statsTimer = setInterval(() => {
      this.stats.receivedFps = this.#received;
      this.stats.drawnFps = this.#drawn;
      this.stats.megabytesPerSecond = this.#bytes / 1e6;
      this.#received = this.#drawn = this.#bytes = 0;
    }, 1000);
  }

  /** Disconnects and removes the overlay canvas. */
  stop(): void {
    this.#running = false;
    this.#socket?.close();
    this.#socket = undefined;
    this.#stopDrawing?.();
    clearInterval(this.#statsTimer);
    this.#canvas?.remove();
    this.#canvas = undefined;
    this.#pending = undefined;
  }

  #createCanvas(): HTMLCanvasElement {
    const canvas = this.storyWindow.document.createElement('canvas');
    // Fixed over the whole viewport, stretched to fit (so frames with another aspect ratio are
    // distorted), and transparent to clicks so the globe stays interactive underneath.
    canvas.style.cssText =
      'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483647';
    this.storyWindow.document.body.appendChild(canvas);
    return canvas;
  }

  #connect(url: string): void {
    const socket = new WebSocket(url);
    socket.binaryType = 'arraybuffer';
    this.#socket = socket;
    socket.onmessage = event => {
      try {
        this.#pending = decodeFrame(event.data as ArrayBuffer); // replaces any frame not yet drawn
        this.#received++;
        this.#bytes += (event.data as ArrayBuffer).byteLength;
      } catch (error) {
        console.warn('bad frame from server', error);
      }
    };
    socket.onclose = () => {
      if (this.#running) setTimeout(() => this.#running && this.#connect(url), 1000);
    };
  }

  #draw(): void {
    const frame = this.#pending;
    const canvas = this.#canvas;
    if (!frame || !canvas) return;
    this.#pending = undefined;
    if (canvas.width !== frame.width || canvas.height !== frame.height) {
      canvas.width = frame.width;
      canvas.height = frame.height;
    }
    const pixels = new Uint8ClampedArray(frame.pixels.buffer as ArrayBuffer, frame.pixels.byteOffset, frame.pixels.byteLength);
    canvas.getContext('2d')!.putImageData(new this.storyWindow.ImageData(pixels, frame.width, frame.height), 0, 0);
    this.#drawn++;
  }
}

export class GeoSpatialController {
  /** The story's window, resolved once when the controller is constructed. */
  readonly storyWindow: StoryWindow = findStoryWindow();
  readonly camera = new CameraController(this.storyWindow);
  readonly controls = new ControlsController(this.storyWindow, this.camera);
  readonly geometry = new GeometryController(this.storyWindow);
  readonly rendering = new RenderingController(this.storyWindow);
  readonly overlay = new OverlayController(this.storyWindow, this.rendering);
}
