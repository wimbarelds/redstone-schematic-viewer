import { Mesh, Quad, Vertex, Vector } from "deepslate";
import { expect, test } from "vite-plus/test";
import { createMeshDrawer, MAX_U16_QUADS } from "./draw-mesh";

const corner = () => Vertex.fromPos(new Vector(0, 0, 0));
const quad = new Quad(corner(), corner(), corner(), corner());
const mesh = (quads: number) => new Mesh(Array.from({ length: quads }, () => quad));

/** Draws meshes of these sizes, and tells what was asked of the graphics card. */
function draw(...sizes: number[]) {
  const drawn: string[] = [];
  let indices = new Uint32Array();
  const gl = {
    UNSIGNED_INT: "u32",
    createBuffer: () => ({}),
    bindBuffer() {},
    bufferData: (_: unknown, data: Uint32Array<ArrayBuffer>) => void (indices = data),
    drawElements: (_: unknown, count: number, type: string) => void drawn.push(`${count} ${type}`),
  };
  const renderer = {
    setVertexAttr() {},
    drawMesh: (small: Mesh) => void drawn.push(`${small.quads.length * 6} u16`),
  };
  const drawMesh = createMeshDrawer(gl as unknown as WebGLRenderingContext, true);
  for (const size of sizes) drawMesh(renderer, mesh(size));
  return { drawn, indices };
}

test("draws every quad of a section that has too many for 16-bit indices", () => {
  const { drawn, indices } = draw(0, MAX_U16_QUADS, 20000, 17000);
  expect(drawn).toEqual([`${MAX_U16_QUADS * 6} u16`, "120000 u32", "102000 u32"]);
  expect(indices.slice(-6).join()).toBe("79996,79997,79998,79996,79998,79999");
});
