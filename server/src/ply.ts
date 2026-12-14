import { mkdir, rename, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import type { MeshData } from '@beamng-passthrough/shared';

/** Where {@link savePly} writes: `server/storage/buffer.ply`, wherever the server was started from. */
export const PLY_PATH = fileURLToPath(new URL('../storage/buffer.ply', import.meta.url));

/**
 * Encodes meshes as one binary little-endian PLY: a `double x y z` vertex per position and a
 * triangle face per index triple. Meshes are concatenated, with each mesh's indices offset to
 * its place in the shared vertex list; non-indexed meshes become sequential triangles.
 */
export function encodePly(meshes: MeshData[]): Buffer {
  let vertexCount = 0;
  let faceCount = 0;
  for (const m of meshes) {
    const vertices = m.positions.length / 3;
    vertexCount += vertices;
    faceCount += Math.floor((m.indices?.length ?? vertices) / 3);
  }

  const header = Buffer.from(
    [
      'ply',
      'format binary_little_endian 1.0',
      'comment ECEF meters, world space',
      `element vertex ${vertexCount}`,
      'property double x',
      'property double y',
      'property double z',
      `element face ${faceCount}`,
      'property list uchar uint vertex_indices',
      'end_header',
      '',
    ].join('\n'),
    'ascii',
  );

  const out = Buffer.allocUnsafe(header.length + vertexCount * 24 + faceCount * 13);
  let offset = header.copy(out);

  for (const m of meshes) {
    const bytes = Buffer.from(m.positions.buffer, m.positions.byteOffset, m.positions.byteLength);
    offset += bytes.copy(out, offset);
  }

  let base = 0;
  for (const m of meshes) {
    const vertices = m.positions.length / 3;
    const triangles = Math.floor((m.indices?.length ?? vertices) / 3);
    for (let t = 0; t < triangles; t++) {
      out[offset++] = 3;
      for (let k = 0; k < 3; k++) {
        const index = m.indices ? m.indices[t * 3 + k] : t * 3 + k;
        offset = out.writeUInt32LE(base + index, offset);
      }
    }
    base += vertices;
  }
  return out;
}

/** Writes the meshes to {@link PLY_PATH}, replacing the previous file. */
export async function savePly(meshes: MeshData[]): Promise<void> {
  await mkdir(new URL('../storage/', import.meta.url), { recursive: true });
  // Write then rename, so anything reading the file never sees a half-written one.
  const tmp = `${PLY_PATH}.tmp`;
  await writeFile(tmp, encodePly(meshes));
  await rename(tmp, PLY_PATH);
}
