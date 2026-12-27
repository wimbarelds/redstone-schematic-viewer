import type { Vec } from "../minecraft/blocks";

const FACES: Array<{ dir: Vec; corners: [Vec, Vec, Vec, Vec] }> = [
  // +X (east)
  {
    dir: [1, 0, 0],
    corners: [
      [1, 0, 0],
      [1, 1, 0],
      [1, 1, 1],
      [1, 0, 1],
    ],
  },
  // -X (west)
  {
    dir: [-1, 0, 0],
    corners: [
      [0, 0, 1],
      [0, 1, 1],
      [0, 1, 0],
      [0, 0, 0],
    ],
  },
  // +Y (up)
  {
    dir: [0, 1, 0],
    corners: [
      [0, 1, 0],
      [0, 1, 1],
      [1, 1, 1],
      [1, 1, 0],
    ],
  },
  // -Y (down)
  {
    dir: [0, -1, 0],
    corners: [
      [0, 0, 1],
      [0, 0, 0],
      [1, 0, 0],
      [1, 0, 1],
    ],
  },
  // +Z (south)
  {
    dir: [0, 0, 1],
    corners: [
      [0, 0, 1],
      [1, 0, 1],
      [1, 1, 1],
      [0, 1, 1],
    ],
  },
  // -Z (north)
  {
    dir: [0, 0, -1],
    corners: [
      [1, 0, 0],
      [0, 0, 0],
      [0, 1, 0],
      [1, 1, 0],
    ],
  },
];

/**
 * Builds exterior triangle vertices (`[x,y,z, ...]`) for the exposed faces of a set of non-air
 * integer voxels. Used to rasterize a clean 2D screen-space silhouette mask of a 3D component.
 */
export function buildVoxelShellTriangles(positions: Vec[]): Float32Array {
  if (positions.length === 0) return new Float32Array(0);
  const occupied = new Set<string>();
  const unique: Vec[] = [];
  for (const pos of positions) {
    const k = `${pos[0]},${pos[1]},${pos[2]}`;
    if (!occupied.has(k)) {
      occupied.add(k);
      unique.push(pos);
    }
  }

  const verts: number[] = [];
  for (const [x, y, z] of unique) {
    for (const { dir, corners } of FACES) {
      if (occupied.has(`${x + dir[0]},${y + dir[1]},${z + dir[2]}`)) continue;
      const [c0, c1, c2, c3] = corners;
      // Two triangles per exposed quad face
      verts.push(
        x + c0[0],
        y + c0[1],
        z + c0[2],
        x + c1[0],
        y + c1[1],
        z + c1[2],
        x + c2[0],
        y + c2[1],
        z + c2[2],
        x + c0[0],
        y + c0[1],
        z + c0[2],
        x + c2[0],
        y + c2[1],
        z + c2[2],
        x + c3[0],
        y + c3[1],
        z + c3[2],
      );
    }
  }
  return new Float32Array(verts);
}
