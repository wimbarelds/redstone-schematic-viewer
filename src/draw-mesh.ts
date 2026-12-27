import type { Mesh } from "deepslate";

/** How many quads the 16-bit indices of a mesh can address, four corners each. */
export const MAX_U16_QUADS = 16383;

const ATTRS = { pos: true, color: true, texture: true, normal: true };

export interface MeshRenderer {
  setVertexAttr(name: string, size: number, buffer?: WebGLBuffer): void;
  drawMesh(mesh: Mesh, options: typeof ATTRS): void;
}

/**
 * Draws meshes of any size. Deepslate numbers the corners of a mesh in 16 bits, so of a section with more quads than
 * that, as detailed textures give, it leaves out the last ones. Those get 32-bit indices, which all of them share.
 */
export function createMeshDrawer(gl: WebGLRenderingContext, uint32Indices: boolean) {
  let indexBuffer: WebGLBuffer | null = null;
  let room = 0;

  function bindIndices(quads: number) {
    indexBuffer ??= gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
    if (quads <= room) return;
    const indices = new Uint32Array(quads * 6);
    for (let i = 0; i < quads; i++) {
      const corner = i * 4;
      indices.set([corner, corner + 1, corner + 2, corner, corner + 2, corner + 3], i * 6);
    }
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    room = quads;
  }

  return (renderer: MeshRenderer, mesh: Mesh) => {
    if (mesh.isEmpty()) return;
    const quads = mesh.quads.length;
    if (quads <= MAX_U16_QUADS || !uint32Indices) {
      renderer.drawMesh(mesh, ATTRS);
      return;
    }
    renderer.setVertexAttr("vertPos", 3, mesh.posBuffer);
    renderer.setVertexAttr("vertColor", 3, mesh.colorBuffer);
    renderer.setVertexAttr("texCoord", 2, mesh.textureBuffer);
    renderer.setVertexAttr("texLimit", 4, mesh.textureLimitBuffer);
    renderer.setVertexAttr("normal", 3, mesh.normalBuffer);
    bindIndices(quads);
    gl.drawElements(gl.TRIANGLES, quads * 6, gl.UNSIGNED_INT, 0);
  };
}
