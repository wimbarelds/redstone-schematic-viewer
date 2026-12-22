import { describe, expect, it } from "vite-plus/test";
import { buildVoxelShellTriangles } from "./voxel-outline";

describe("buildVoxelShellTriangles", () => {
  it("produces 12 triangles (6 exposed faces) for a single voxel", () => {
    const verts = buildVoxelShellTriangles([[0, 0, 0]]);
    // 12 triangles * 3 vertices * 3 floats = 108 floats
    expect(verts.length / 9).toBe(12);
  });

  it("culls shared internal faces between adjacent voxels", () => {
    // 2x1x1 bar has 10 exposed faces -> 20 triangles
    const verts = buildVoxelShellTriangles([
      [0, 0, 0],
      [1, 0, 0],
    ]);
    expect(verts.length / 9).toBe(20);
  });

  it("deduplicates duplicate positions (e.g. block + item frame sharing a cell)", () => {
    const verts = buildVoxelShellTriangles([
      [0, 0, 0],
      [0, 0, 0],
    ]);
    expect(verts.length / 9).toBe(12);
  });
});
