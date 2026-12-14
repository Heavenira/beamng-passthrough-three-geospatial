import { buildCaptureArgs, FfmpegSource, type CaptureBackend } from './ffmpeg-source';
import type { FrameSource } from './frame-source';
import { TestPatternSource } from './test-pattern-source';

function intEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`invalid ${name}: ${JSON.stringify(raw)} (expected an integer from ${min} to ${max})`);
  }
  return value;
}

/** The frame settings from the environment, with defaults for anything unset. */
export function readFrameConfig() {
  const source = process.env.FRAME_SOURCE || 'test';
  if (source !== 'test' && source !== 'ffmpeg') {
    throw new Error(`invalid FRAME_SOURCE: ${JSON.stringify(source)} (expected "test" or "ffmpeg")`);
  }
  const backend = process.env.CAPTURE_BACKEND || 'gfxcapture';
  if (backend !== 'gfxcapture' && backend !== 'gdigrab' && backend !== 'ddagrab') {
    throw new Error(
      `invalid CAPTURE_BACKEND: ${JSON.stringify(backend)} (expected "gfxcapture", "gdigrab" or "ddagrab")`,
    );
  }
  return {
    source,
    width: intEnv('FRAME_WIDTH', 960, 1, 7680),
    height: intEnv('FRAME_HEIGHT', 540, 1, 4320),
    fps: intEnv('FRAME_FPS', 60, 1, 240),
    ffmpegPath: process.env.FFMPEG_PATH || 'ffmpeg',
    backend: backend as CaptureBackend,
    windowTitle: process.env.CAPTURE_WINDOW_TITLE || undefined,
    windowExe: process.env.CAPTURE_WINDOW_EXE || '(?i).*beamng.*',
  };
}

export type FrameConfig = ReturnType<typeof readFrameConfig>;

export function createFrameSource(config: FrameConfig): FrameSource {
  if (config.source === 'test') return new TestPatternSource(config.width, config.height, config.fps);
  return new FfmpegSource({
    ffmpegPath: config.ffmpegPath,
    args: buildCaptureArgs(config),
    width: config.width,
    height: config.height,
  });
}
