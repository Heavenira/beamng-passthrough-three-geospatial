import type { Frame, FrameSource } from './frame-source';

/**
 * A synthetic, opaque, moving test pattern: a colour gradient that scrolls, plus a white bar
 * that sweeps across once a second. Works anywhere, so the whole pipeline can be exercised
 * (and its frame rate measured) without BeamNG.
 */
export class TestPatternSource implements FrameSource {
  #timer: NodeJS.Timeout | undefined;
  #rgba: Buffer;

  constructor(
    private readonly width: number,
    private readonly height: number,
    private readonly fps: number,
  ) {
    this.#rgba = Buffer.allocUnsafe(width * height * 4);
  }

  start(onFrame: (frame: Frame) => void): void {
    if (this.#timer) return;
    const started = Date.now();
    this.#timer = setInterval(() => {
      this.#draw(Date.now() - started);
      onFrame({ width: this.width, height: this.height, rgba: this.#rgba });
    }, 1000 / this.fps);
  }

  stop(): void {
    clearInterval(this.#timer);
    this.#timer = undefined;
  }

  #draw(elapsedMs: number): void {
    const { width, height } = this;
    const out = this.#rgba;
    const scroll = Math.floor(elapsedMs / 8);
    const barX = Math.floor(((elapsedMs % 1000) / 1000) * width);
    let o = 0;
    for (let y = 0; y < height; y++) {
      const g = Math.floor((y * 255) / height);
      for (let x = 0; x < width; x++) {
        const onBar = x >= barX && x < barX + 6;
        out[o++] = onBar ? 255 : (x + scroll) & 255;
        out[o++] = onBar ? 255 : g;
        out[o++] = onBar ? 255 : 128;
        out[o++] = 255;
      }
    }
  }
}
