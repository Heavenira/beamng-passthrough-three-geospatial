// Wire format for one video frame (a screenshot of BeamNG), sent from the server to the browser
// as a binary WebSocket message on the `/frames` socket.
//
// Layout (little-endian `u32`s):
//
//   header (24 bytes)  kind (= FRAME_MESSAGE_KIND), width, height, pixelFormat, frameNumber, reserved
//   pixels             width * height * 4 bytes, rows top to bottom, no padding
//
// `pixelFormat` says what the pixel bytes are. Only RGBA8 exists so far; the alpha byte is 255 for
// an opaque frame, and is where a future chroma key or mask would write transparency.

/** First `u32` of a frame message (the geometry format uses 1). */
export const FRAME_MESSAGE_KIND = 2;

/** URL path of the server's frame socket. */
export const FRAMES_PATH = '/frames';

/** `pixelFormat` value: 4 bytes per pixel, `R G B A`, straight (non-premultiplied) alpha. */
export const PIXEL_FORMAT_RGBA8 = 1;

export const FRAME_HEADER_BYTES = 24;

export interface DecodedFrame {
  width: number;
  height: number;
  /** Increases by one per frame the server produced; gaps mean frames were dropped. */
  frameNumber: number;
  /** RGBA8 pixels, a view into the message buffer (no copy). */
  pixels: Uint8Array;
}

/** The 24 header bytes for a frame of the given size; the pixels follow them in the message. */
export function encodeFrameHeader(width: number, height: number, frameNumber: number): Uint8Array {
  const bytes = new Uint8Array(FRAME_HEADER_BYTES);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, FRAME_MESSAGE_KIND, true);
  view.setUint32(4, width, true);
  view.setUint32(8, height, true);
  view.setUint32(12, PIXEL_FORMAT_RGBA8, true);
  view.setUint32(16, frameNumber >>> 0, true);
  return bytes;
}

/**
 * Reads a frame message.
 * @throws {Error} If the message isn't a frame, has an unknown pixel format, or is the wrong size.
 */
export function decodeFrame(buffer: ArrayBuffer): DecodedFrame {
  if (buffer.byteLength < FRAME_HEADER_BYTES) throw new Error('frame is shorter than its header');
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== FRAME_MESSAGE_KIND) throw new Error('not a frame message');
  const width = view.getUint32(4, true);
  const height = view.getUint32(8, true);
  if (view.getUint32(12, true) !== PIXEL_FORMAT_RGBA8) throw new Error('unknown pixel format');
  if (buffer.byteLength !== FRAME_HEADER_BYTES + width * height * 4) throw new Error('frame has the wrong size');
  return {
    width,
    height,
    frameNumber: view.getUint32(16, true),
    pixels: new Uint8Array(buffer, FRAME_HEADER_BYTES, width * height * 4),
  };
}
