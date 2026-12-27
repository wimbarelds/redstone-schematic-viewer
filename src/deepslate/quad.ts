import { vec3, type mat4 } from "gl-matrix";
import type { Color } from "./colors";
import type { UV } from "./resources";

export type Position = [number, number, number];

export interface Vertex {
  pos: Position;
  texture: [number, number];
}

const moving = vec3.create();

/** One side of a part of a model, with its corners counterclockwise as seen from the front. */
export class Quad {
  readonly vertices: Vertex[];
  readonly color: Color;
  /** The part of the atlas that it stays within. */
  readonly limit: UV;
  /** Where it seems to face for the light, if that is not where it does. */
  readonly litAs: Position | undefined;
  /** Whether it is darker in the corners between blocks. */
  readonly darkens: boolean;

  constructor(vertices: Vertex[], color: Color, limit: UV, litAs?: Position, darkens = false) {
    this.vertices = vertices;
    this.color = color;
    this.limit = limit;
    this.litAs = litAs;
    this.darkens = darkens;
  }

  transform(matrix: mat4) {
    for (const vertex of this.vertices) {
      const [x, y, z] = vec3.transformMat4(moving, vertex.pos, matrix);
      vertex.pos = [x, y, z];
    }
  }

  /** Where it faces for the light. */
  normal(): Position {
    if (this.litAs) return this.litAs;
    const [a, b, c] = this.vertices.map(({ pos }) => pos);
    const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const [vx, vy, vz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const [x, y, z] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    if (x === 0 && y === 0 && z === 0) return [x, y, z];
    const scale = 1 / Math.sqrt(x * x + y * y + z * z);
    return [x * scale, y * scale, z * scale];
  }
}

export function transformed(quads: Quad[], matrix: mat4): Quad[] {
  for (const quad of quads) quad.transform(matrix);
  return quads;
}
