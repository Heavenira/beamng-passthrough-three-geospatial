import { spawn, type ChildProcess } from 'node:child_process';

import { FrameSlicer, type Frame, type FrameSource } from './frame-source';

export type CaptureBackend = 'gfxcapture' | 'gdigrab' | 'ddagrab';

export interface CaptureOptions {
  backend: CaptureBackend;
  /**
   * The window title to capture. For `gdigrab` it must match exactly (without it the whole desktop
   * is captured); for `gfxcapture` it's a regular expression. `ddagrab` ignores it.
   */
  windowTitle?: string;
  /**
   * `gfxcapture` only: a regular expression matched against the window's executable name. This is
   * the stable way to find BeamNG, since its window title changes with focus and version.
   */
  windowExe?: string;
  /** Output size; the capture is scaled to this. */
  width: number;
  height: number;
  fps: number;
}

/**
 * ffmpeg arguments that capture the screen (Windows only) and write raw RGBA frames of
 * `width x height` to stdout.
 *
 * - `gfxcapture` uses Windows Graphics Capture (needs a recent ffmpeg): it captures one window,
 *   even when other windows cover it, and works with Direct3D 12 and Vulkan games. Windowed only.
 * - `gdigrab` can capture a single window by exact title but, being GDI based, can return black
 *   for DirectX games.
 * - `ddagrab` uses the Desktop Duplication API and captures a whole monitor, which works for
 *   fullscreen games but includes everything else on that monitor (so Chrome on the same monitor
 *   would capture its own overlay).
 */
export function buildCaptureArgs(options: CaptureOptions): string[] {
  const { backend, windowTitle, windowExe, width, height, fps } = options;
  const common = ['-hide_banner', '-loglevel', 'error', '-fflags', 'nobuffer', '-flags', 'low_delay'];

  let input: string[];
  let filter: string;
  if (backend === 'gfxcapture') {
    // Option values are single-quoted so regex characters (`:` `,` `[` ...) aren't read as filter syntax.
    const selectors = [windowExe && `window_exe=${quote(windowExe)}`, windowTitle && `window_title=${quote(windowTitle)}`];
    const selector = selectors.filter(Boolean).join(':');
    if (!selector) throw new Error('gfxcapture needs CAPTURE_WINDOW_EXE or CAPTURE_WINDOW_TITLE to pick a window');
    input = ['-f', 'lavfi', '-i', `gfxcapture=${selector}:max_framerate=${fps}:capture_cursor=0:resize_mode=scale_aspect`];
    filter = `hwdownload,format=bgra,scale=${width}:${height}`;
  } else if (backend === 'ddagrab') {
    input = ['-f', 'lavfi', '-i', `ddagrab=output_idx=0:framerate=${fps}:draw_mouse=0`];
    filter = `hwdownload,format=bgra,scale=${width}:${height}`;
  } else {
    input = ['-f', 'gdigrab', '-framerate', String(fps), '-draw_mouse', '0', '-i', windowTitle ? `title=${windowTitle}` : 'desktop'];
    filter = `scale=${width}:${height}`;
  }
  return [...common, ...input, '-vf', filter, '-pix_fmt', 'rgba', '-an', '-f', 'rawvideo', 'pipe:1'];
}

/** Single-quotes a filter option value; ffmpeg reads everything inside the quotes literally. */
function quote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export interface FfmpegSourceOptions {
  /** The ffmpeg executable: a name on PATH, or a full path. */
  ffmpegPath: string;
  /** Complete ffmpeg arguments; they must write raw RGBA frames of `width x height` to stdout. */
  args: string[];
  width: number;
  height: number;
  /** Receives ffmpeg's stderr lines and our own messages. Defaults to `console.warn`. */
  onLog?: (line: string) => void;
}

/** A frame source backed by an ffmpeg child process. */
export class FfmpegSource implements FrameSource {
  #child: ChildProcess | undefined;

  constructor(private readonly options: FfmpegSourceOptions) {}

  start(onFrame: (frame: Frame) => void): void {
    if (this.#child) return;
    const { ffmpegPath, args, width, height } = this.options;
    const log = this.options.onLog ?? (line => console.warn(`[ffmpeg] ${line}`));

    const child = spawn(ffmpegPath, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    this.#child = child;

    const slicer = new FrameSlicer(width * height * 4, rgba => onFrame({ width, height, rgba }));
    child.stdout!.on('data', (chunk: Buffer) => slicer.push(chunk));
    child.stderr!.on('data', (chunk: Buffer) => {
      for (const line of chunk.toString().split(/\r?\n/)) if (line.trim()) log(line);
    });
    child.on('error', error => {
      log(
        (error as NodeJS.ErrnoException).code === 'ENOENT'
          ? `could not start "${ffmpegPath}": not found. Install ffmpeg or set FFMPEG_PATH.`
          : `could not start ffmpeg: ${error.message}`,
      );
      this.#child = undefined;
    });
    child.on('exit', (code, signal) => {
      if (this.#child === child) {
        log(`ffmpeg exited (${signal ?? `code ${code}`}). The capture stops until a browser reconnects.`);
        this.#child = undefined;
      }
    });
  }

  stop(): void {
    const child = this.#child;
    this.#child = undefined;
    child?.kill();
  }
}
