// Binary wire format for a snapshot of the browser's loaded geometry. Unlike the JSON messages,
// this is sent as a binary WebSocket frame (the server tells them apart with `isBinary`).
//
// Layout (all integers are little-endian `u32`; floats are IEEE-754 `f64`, assumed little-endian):
//
//   header (16 bytes)   kind: u32 (= GEOMETRY_MESSAGE_KIND), meshCount: u32, 8 reserved bytes (0)
//   per mesh:
//     vertexCount: u32
//     indexCount:  u32                 0 = non-indexed (every 3 vertices form a triangle)
//     positions:   f64 x (vertexCount * 3)   `x y z` in ECEF meters, world space
//     indices:     u32 x indexCount          vertex indices, 3 per triangle
//     padding to the next multiple of 8 bytes
//
// Every section starts on an 8-byte boundary, so the arrays can be viewed in place without copying.

/** First `u32` of a geometry frame. */
export const GEOMETRY_MESSAGE_KIND = 1;

const HEADER_BYTES = 16;
const MESH_HEADER_BYTES = 8;

/** One mesh's geometry, in world space. */
export interface MeshData {
  /** `[x, y, z, x, y, z, ...]` in ECEF meters. */
  positions: Float64Array;
  /** Triangle vertex indices, or `undefined` for a non-indexed mesh. */
  indices?: Uint32Array;
}

const align8 = (n: number) => (n + 7) & ~7;

/** Packs meshes into one `ArrayBuffer`; see the layout above. */
export function encodeGeometry(meshes: MeshData[]): ArrayBuffer {
  let total = HEADER_BYTES;
  for (const m of meshes) {
    total += MESH_HEADER_BYTES + m.positions.byteLength + align8(m.indices?.byteLength ?? 0);
  }

  const buffer = new ArrayBuffer(total);
  const view = new DataView(buffer);
  view.setUint32(0, GEOMETRY_MESSAGE_KIND, true);
  view.setUint32(4, meshes.length, true);

  let offset = HEADER_BYTES;
  for (const m of meshes) {
    const vertexCount = m.positions.length / 3;
    const indexCount = m.indices?.length ?? 0;
    view.setUint32(offset, vertexCount, true);
    view.setUint32(offset + 4, indexCount, true);
    offset += MESH_HEADER_BYTES;

    new Float64Array(buffer, offset, vertexCount * 3).set(m.positions);
    offset += m.positions.byteLength;

    if (m.indices) new Uint32Array(buffer, offset, indexCount).set(m.indices);
    offset += align8(indexCount * 4);
  }
  return buffer;
}

/**
 * Reads a buffer made by {@link encodeGeometry}. The returned arrays are views into `buffer`
 * (no copy), so `buffer` must start on an 8-byte boundary, e.g. a fresh `ArrayBuffer`.
 * @throws {Error} If the buffer isn't a geometry frame or is truncated.
 */
export function decodeGeometry(buffer: ArrayBuffer): MeshData[] {
  if (buffer.byteLength < HEADER_BYTES) throw new Error('geometry frame is shorter than its header');
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== GEOMETRY_MESSAGE_KIND) throw new Error('not a geometry frame');
  const meshCount = view.getUint32(4, true);

  const meshes: MeshData[] = [];
  let offset = HEADER_BYTES;
  for (let i = 0; i < meshCount; i++) {
    if (offset + MESH_HEADER_BYTES > buffer.byteLength) throw new Error('geometry frame is truncated');
    const vertexCount = view.getUint32(offset, true);
    const indexCount = view.getUint32(offset + 4, true);
    offset += MESH_HEADER_BYTES;

    const positionBytes = vertexCount * 3 * 8;
    if (offset + positionBytes + align8(indexCount * 4) > buffer.byteLength) {
      throw new Error('geometry frame is truncated');
    }
    const positions = new Float64Array(buffer, offset, vertexCount * 3);
    offset += positionBytes;

    const indices = indexCount ? new Uint32Array(buffer, offset, indexCount) : undefined;
    offset += align8(indexCount * 4);

    meshes.push({ positions, indices });
  }
  return meshes;
}
