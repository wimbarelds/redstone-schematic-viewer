// The 3D model of a scene, in sections, so that a change only makes the ones over again that it is in.
import type { Resources } from "../deepslate/resources";
import type { mat4 } from "gl-matrix";
import {
  ATTRIBUTES,
  hiddenSides,
  place,
  roomFor,
  shapesIn,
  sloped,
  type Attribute,
  type Kind,
  type Quads,
} from "./block-shapes";
import type { PlacedBlock, Vec } from "../minecraft/blocks";
import { darken, fullAround } from "./corners";
import { cornerHeight } from "./liquids";

/** How many blocks long a section is. */
const SECTION = 16;
/** How many quads 16-bit indices can address, four corners each. */
export const MAX_U16_QUADS = 16383;

/** The block on each side, in the order that `hiddenSides` wants them. */
const BESIDE: Vec[] = [
  [0, 1, 0],
  [0, -1, 0],
  [-1, 0, 0],
  [1, 0, 0],
  [0, 0, -1],
  [0, 0, 1],
];
/** What the shader calls them. */
const IN_SHADER: Record<Attribute, [name: string, size: number]> = {
  pos: ["vertPos", 3],
  color: ["vertColor", 3],
  texture: ["texCoord", 2],
  limit: ["texLimit", 4],
  normal: ["normal", 3],
  dark: ["dark", 1],
};

export type ModelBlock = Pick<PlacedBlock, "pos" | "id" | "properties">;

export interface AttributeSetter {
  setVertexAttr(name: string, size: number, buffer: WebGLBuffer): void;
}

type Buffers = Record<Attribute, WebGLBuffer>;

interface Section {
  at: Vec;
  /** Everything that decides how it looks: the kind, hidden sides and position of every block, and how liquids stand. */
  content: number[];
  solid?: { count: number; buffers: Buffers };
  seeThrough?: Quads;
}

/** The see-through quads of all sections, which have to be drawn from back to front. */
interface SeeThrough {
  count: number;
  buffers: Buffers;
  /** The middle of each quad, times four. */
  middles: Float32Array;
  depths: Float32Array;
  order: Int32Array;
  indices: Uint16Array<ArrayBuffer> | Uint32Array<ArrayBuffer>;
  indexBuffer: WebGLBuffer;
}

const isSame = (a: number[], b: number[]) =>
  a.length === b.length && a.every((value, i) => value === b[i]);

export class SceneModel {
  private gl: WebGLRenderingContext;
  private hasU32: boolean;
  private sections = new Map<string, Section>();
  private seeThrough: SeeThrough | undefined;
  /** The corners of quad after quad, which all sections share. */
  private indices: { buffer: WebGLBuffer; room: number } | undefined;

  constructor(gl: WebGLRenderingContext) {
    this.gl = gl;
    this.hasU32 = Boolean(gl.getExtension("OES_element_index_uint"));
  }

  update(resources: Resources, size: Vec, blocks: ModelBlock[]) {
    const steps = this.updateSteps(resources, size, blocks);
    while (!steps.next().done);
  }

  /** Makes this the model of these blocks. It shows what it was before until all steps are done. */
  *updateSteps(resources: Resources, size: Vec, blocks: ModelBlock[]): Generator<void, void> {
    const shapes = shapesIn(resources);
    const [w, h, d] = size;
    const grid = new Map<number, Kind>();
    const at = (x: number, y: number, z: number) =>
      x < 0 || y < 0 || z < 0 || x >= w || y >= h || z >= d
        ? undefined
        : grid.get((x * h + y) * d + z);
    const contentAt = ([x, y, z]: Vec) => at(x, y, z)?.content;

    type Placed = { kind: Kind; pos: Vec };
    const parts = new Map<string, { at: Vec; placed: Placed[] }>();
    for (const { pos, id, properties } of blocks) {
      const kind = shapes.kindOf(id, properties);
      const [x, y, z] = pos;
      const index = (x * h + y) * d + z;
      // Mobs and frames share the place of a block, and come after it.
      if (!grid.has(index)) grid.set(index, kind);
      const where = pos.map((v) => Math.floor(v / SECTION)) as Vec;
      const key = where.join();
      const part = parts.get(key);
      if (part) part.placed.push({ kind, pos });
      else parts.set(key, { at: where, placed: [{ kind, pos }] });
    }
    yield;

    const next = new Map<string, Section>();
    try {
      for (const [key, { at: where, placed }] of parts) {
        const content: number[] = [];
        const around: number[] = [];
        const looks = placed.map(({ kind, pos }) => {
          const [x, y, z] = pos;
          const hidden = hiddenSides(kind, (side) => {
            const [dx, dy, dz] = BESIDE[side];
            return at(x + dx, y + dy, z + dz);
          });
          content.push(kind.nr, hidden, x, y, z);
          const shape = shapes.shapeOf(kind, hidden);
          const full = shape.darkens.includes(true)
            ? fullAround((dx, dy, dz) => at(x + dx, y + dy, z + dz)?.opaque)
            : 0;
          content.push(full);
          around.push(full);
          if (!kind.flows || !shape.count) return shape;
          const heights = [0, 1, 2, 3].map((corner) =>
            cornerHeight(contentAt, pos, [corner >> 1, corner & 1]),
          );
          content.push(...heights);
          return sloped(shape, heights);
        });
        const before = this.sections.get(key);
        if (before && isSame(before.content, content)) {
          next.set(key, before);
          continue;
        }

        const gather = (seeThrough: boolean) => {
          const isOne = (i: number) => placed[i].kind.seeThrough === seeThrough;
          const count = looks.reduce((sum, look, i) => sum + (isOne(i) ? look.count : 0), 0);
          if (!count) return undefined;
          const quads = roomFor(count);
          let filled = 0;
          looks.forEach((look, i) => {
            if (!isOne(i)) return;
            place(look, quads, filled, ...placed[i].pos);
            if (around[i]) darken(look, quads, filled, around[i]);
            filled += look.count;
          });
          return quads;
        };
        const solid = gather(false);
        next.set(key, {
          at: where,
          content,
          solid: solid && { count: solid.count, buffers: this.upload(solid) },
          seeThrough: gather(true),
        });
        yield;
      }

      const old = [...this.sections.values()];
      const kept = new Set(next.values());
      const gone = old.filter((section) => !kept.has(section));
      if (!gone.length && old.length === next.size) return;
      for (const { solid } of gone) this.free(solid?.buffers);
      // Of quads in the same place the last one wins, so they always have to go in the same order.
      const inOrder = [...next].sort(([, a], [, b]) => {
        const axis = a.at.findIndex((v, i) => v !== b.at[i]);
        return a.at[axis] - b.at[axis];
      });
      this.sections = new Map(inOrder);
      this.gatherSeeThrough();
    } finally {
      // Stopped halfway, what was made so far is of no use.
      const used = new Set(this.sections.values());
      for (const section of next.values())
        if (!used.has(section)) this.free(section.solid?.buffers);
    }
  }

  private upload(quads: Quads): Buffers {
    const { gl } = this;
    const buffers = ATTRIBUTES.map((name) => {
      const buffer = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, quads[name], gl.STATIC_DRAW);
      return [name, buffer];
    });
    return Object.fromEntries(buffers) as Buffers;
  }

  private free(buffers: Buffers | undefined) {
    for (const buffer of Object.values(buffers ?? {})) this.gl.deleteBuffer(buffer);
  }

  private gatherSeeThrough() {
    const { gl } = this;
    this.free(this.seeThrough?.buffers);
    gl.deleteBuffer(this.seeThrough?.indexBuffer ?? null);
    this.seeThrough = undefined;
    const lists = [...this.sections.values()].flatMap((section) => section.seeThrough ?? []);
    let count = lists.reduce((sum, list) => sum + list.count, 0);
    if (!count) return;
    const all = roomFor(count);
    let filled = 0;
    for (const list of lists) {
      place(list, all, filled, 0, 0, 0);
      filled += list.count;
    }
    if (!this.hasU32) count = Math.min(count, MAX_U16_QUADS);

    const middles = new Float32Array(count * 3);
    for (let i = 0; i < count * 12; i++) middles[Math.floor(i / 12) * 3 + (i % 3)] += all.pos[i];
    this.seeThrough = {
      count,
      buffers: this.upload(all),
      middles,
      depths: new Float32Array(count),
      order: Int32Array.from({ length: count }, (_, i) => i),
      indices: this.hasU32 ? new Uint32Array(count * 6) : new Uint16Array(count * 6),
      indexBuffer: gl.createBuffer()!,
    };
  }

  /** Draws what is solid first, and then what is see-through from back to front. */
  draw(renderer: AttributeSetter, matrix: mat4, orthographic: boolean) {
    const { gl } = this;
    gl.depthMask(true);
    for (const { solid } of this.sections.values()) {
      if (!solid) continue;
      const count = this.hasU32 ? solid.count : Math.min(solid.count, MAX_U16_QUADS);
      this.bind(renderer, solid.buffers);
      this.bindIndices(count);
      gl.drawElements(gl.TRIANGLES, count * 6, this.indexType, 0);
    }
    if (!this.seeThrough) return;
    gl.depthMask(false);
    this.sortSeeThrough(this.seeThrough, matrix, orthographic);
    this.bind(renderer, this.seeThrough.buffers);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.seeThrough.indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.seeThrough.indices, gl.DYNAMIC_DRAW);
    gl.drawElements(gl.TRIANGLES, this.seeThrough.count * 6, this.indexType, 0);
    gl.depthMask(true);
  }

  private get indexType() {
    return this.hasU32 ? this.gl.UNSIGNED_INT : this.gl.UNSIGNED_SHORT;
  }

  private bind(renderer: AttributeSetter, buffers: Buffers) {
    for (const name of ATTRIBUTES) renderer.setVertexAttr(...IN_SHADER[name], buffers[name]);
  }

  private bindIndices(count: number) {
    const { gl } = this;
    this.indices ??= { buffer: gl.createBuffer()!, room: 0 };
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indices.buffer);
    if (count <= this.indices.room) return;
    const indices = this.hasU32 ? new Uint32Array(count * 6) : new Uint16Array(count * 6);
    for (let quad = 0; quad < count; quad++) setCorners(indices, quad, quad);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    this.indices.room = count;
  }

  private sortSeeThrough(batch: SeeThrough, matrix: mat4, orthographic: boolean) {
    const { middles, depths, order, indices, count } = batch;
    const along = (row: number, i: number) =>
      (matrix[row] * middles[i] +
        matrix[row + 4] * middles[i + 1] +
        matrix[row + 8] * middles[i + 2]) /
        4 +
      matrix[row + 12];
    for (let quad = 0; quad < count; quad++) {
      const i = quad * 3;
      const z = along(2, i);
      depths[quad] = orthographic ? -z : along(0, i) ** 2 + along(1, i) ** 2 + z ** 2;
    }
    order.sort((a, b) => depths[b] - depths[a]);
    for (let i = 0; i < count; i++) setCorners(indices, i, order[i]);
  }

  dispose() {
    for (const { solid } of this.sections.values()) this.free(solid?.buffers);
    this.sections.clear();
    this.gatherSeeThrough();
    this.gl.deleteBuffer(this.indices?.buffer ?? null);
    this.indices = undefined;
  }
}

/** The two triangles of a quad. */
function setCorners(indices: Uint16Array | Uint32Array, at: number, quad: number) {
  const corner = quad * 4;
  const i = at * 6;
  indices[i] = corner;
  indices[i + 1] = corner + 1;
  indices[i + 2] = corner + 2;
  indices[i + 3] = corner;
  indices[i + 4] = corner + 2;
  indices[i + 5] = corner + 3;
}
