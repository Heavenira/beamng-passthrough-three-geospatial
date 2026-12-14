/** One frame of RGBA8 pixels (4 bytes per pixel, rows top to bottom). */
export interface Frame {
  width: number;
  height: number;
  /** Only valid during the callback it was passed to: copy it if you need to keep it. */
  rgba: Buffer;
}

/**
 * Something that produces frames: a synthetic test pattern, or a capture of the BeamNG window.
 * Everything downstream (the frame server, the browser) only depends on this.
 */
export interface FrameSource {
  /** Starts producing frames, calling `onFrame` for each one. */
  start(onFrame: (frame: Frame) => void): void;
  /** Stops producing frames and releases anything the source started. Safe to call twice. */
  stop(): void;
}

/**
 * Cuts a stream of arbitrarily sized chunks (e.g. ffmpeg's stdout) into whole frames.
 * Each emitted buffer is a fresh allocation the caller can keep.
 */
export class FrameSlicer {
  #frame: Buffer;
  #filled = 0;

  constructor(
    readonly frameBytes: number,
    private readonly onFrame: (frame: Buffer) => void,
  ) {
    this.#frame = Buffer.allocUnsafe(frameBytes);
  }

  push(chunk: Buffer): void {
    let offset = 0;
    while (offset < chunk.length) {
      const n = Math.min(chunk.length - offset, this.frameBytes - this.#filled);
      chunk.copy(this.#frame, this.#filled, offset, offset + n);
      this.#filled += n;
      offset += n;
      if (this.#filled === this.frameBytes) {
        const done = this.#frame;
        this.#frame = Buffer.allocUnsafe(this.frameBytes);
        this.#filled = 0;
        this.onFrame(done);
      }
    }
  }
}
