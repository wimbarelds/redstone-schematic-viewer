// The shape of every kind of block, worked out once and kept the way the graphics card wants it.
import { mat4 } from "gl-matrix";
import type { BlockDefinition } from "../deepslate/block-definition";
import { BlockState } from "../deepslate/block-state";
import type { Cull } from "../deepslate/cull";
import type { Identifier } from "../deepslate/identifier";
import { transformed, type Quad } from "../deepslate/quad";
import type { Resources } from "../deepslate/resources";
import { specialQuads } from "../deepslate/special-blocks";
import { contentOf, type Content } from "./liquids";
import { MOBS, mobOffset } from "../minecraft/models/mobs";
import { fallbackProperties } from "../minecraft/resources";

/** How many numbers each corner of a quad has for the graphics card. */
export const PER_CORNER = { pos: 3, color: 3, texture: 2, limit: 4, normal: 3, dark: 1 } as const;
export type Attribute = keyof typeof PER_CORNER;
export const ATTRIBUTES = Object.keys(PER_CORNER) as Attribute[];

/** Quads, with the numbers of their four corners one after the other. */
export type Quads = { count: number } & Record<Attribute, Float32Array<ArrayBuffer>>;
/** The quads of a block, and which of them are darker in the corners between blocks. */
export type Shape = Quads & { darkens: boolean[] };

export function roomFor(count: number): Quads {
  const room = (name: Attribute) => new Float32Array(count * 4 * PER_CORNER[name]);
  return {
    count,
    pos: room("pos"),
    color: room("color"),
    texture: room("texture"),
    limit: room("limit"),
    normal: room("normal"),
    dark: room("dark"),
  };
}

/** The sides that can be hidden by the block next to it. */
const SIDES = ["up", "down", "west", "east", "north", "south"] as const;

/** A block with its properties, wherever it is. */
export interface Kind {
  /** Different for every kind, also between texture packs. */
  nr: number;
  id: string;
  state: BlockState;
  definition: BlockDefinition | null | undefined;
  opaque: boolean;
  selfCulling: boolean;
  seeThrough: boolean;
  wet: boolean;
  content: Content;
  /** Whether its top meets that of the liquids around it. */
  flows: boolean;
  /** By which sides are hidden, one bit for each of them. */
  shapes: Array<Shape | undefined>;
}

let kindsSoFar = 0;

export class BlockShapes {
  private kinds = new Map<string, Kind>();
  private resources: Resources;

  constructor(resources: Resources) {
    this.resources = resources;
  }

  kindOf(id: string, properties: Record<string, string>): Kind {
    let key = id;
    for (const name in properties) key += `,${name}=${properties[name]}`;
    const known = this.kinds.get(key);
    // Item frames get another definition for every new item that is put in one.
    if (known?.definition === this.definitionOf(known?.state.name) && known) return known;

    const state = new BlockState("minecraft:" + id, { ...fallbackProperties(id), ...properties });
    const flags = this.resources.getBlockFlags(state.name);
    const kind: Kind = {
      nr: ++kindsSoFar,
      id,
      state,
      definition: this.definitionOf(state.name),
      opaque: Boolean(flags?.opaque),
      selfCulling: Boolean(flags?.self_culling),
      seeThrough: Boolean(flags?.semi_transparent),
      wet: state.isWaterlogged(),
      content: contentOf(id, state.properties),
      flows: id === "water" || id === "lava" || id === "bubble_column",
      shapes: [],
    };
    this.kinds.set(key, kind);
    return kind;
  }

  private definitionOf(name: Identifier | undefined) {
    return name && this.resources.getBlockDefinition(name);
  }

  shapeOf(kind: Kind, hidden: number): Shape {
    return (kind.shapes[hidden] ??= shapeOf(this.make(kind, hidden), givesLight(kind)));
  }

  private make({ state }: Kind, hidden: number): Quad[] {
    const cull = Object.fromEntries(SIDES.map((side, i) => [side, Boolean(hidden & (1 << i))]));
    return quadsIn(state, this.resources, cull);
  }
}

/** The quads of a block: those of its model, and those that the game draws in code. */
export function quadsIn(state: BlockState, resources: Resources, cull: Cull = {}): Quad[] {
  const { name, properties } = state;
  try {
    const definition = resources.getBlockDefinition(name);
    const own = definition?.quads(name, properties, resources, cull) ?? [];
    if (MOBS.has(name.path))
      return transformed(own, mat4.fromTranslation(mat4.create(), mobOffset(properties)));
    return [...own, ...specialQuads(state, resources, cull)];
  } catch (error) {
    console.error(`Error rendering block ${name.toString()}`, error);
    return [];
  }
}

const shapes = new WeakMap<Resources, BlockShapes>();
/** The shapes of the blocks in a texture pack, which everything that draws them shares. */
export function shapesIn(resources: Resources): BlockShapes {
  let known = shapes.get(resources);
  if (!known) shapes.set(resources, (known = new BlockShapes(resources)));
  return known;
}

function shapeOf(list: Quad[], givesLight: boolean): Shape {
  const quads = roomFor(list.length);
  list.forEach((quad, i) => {
    const normal = quad.normal();
    quad.vertices.forEach((vertex, j) => {
      const corner = i * 4 + j;
      quads.pos.set(vertex.pos, corner * 3);
      quads.color.set(quad.color, corner * 3);
      quads.texture.set(vertex.texture, corner * 2);
      quads.limit.set(quad.limit, corner * 4);
      quads.normal.set(normal, corner * 3);
    });
  });
  return { ...quads, darkens: list.map((quad) => quad.darkens && !givesLight) };
}

/** Full blocks that always give light. */
const LIGHTS =
  /^(glowstone|sea_lantern|shroomlight|magma_block|jack_o_lantern|beacon|crying_obsidian|\w+_froglight)$/;
const givesLight = ({ id, state }: Kind) => LIGHTS.test(id) || state.properties.lit === "true";

/** Which sides of a block cannot be seen because of the blocks next to it, given in the order of `SIDES`. */
export function hiddenSides(kind: Kind, beside: (side: number) => Kind | undefined): number {
  let hidden = 0;
  for (let side = 0; side < 6; side++) {
    const other = beside(side);
    if (!other) continue;
    const isHidden =
      (other.selfCulling && other.id === kind.id) ||
      (other.opaque ? side !== 0 || !kind.wet : kind.wet && other.wet);
    if (isHidden) hidden |= 1 << side;
  }
  return hidden;
}

/** Puts quads in a larger list, moved by whole blocks. */
export function place(from: Quads, to: Quads, at: number, x: number, y: number, z: number) {
  const { pos } = to;
  const start = at * 12;
  for (let i = 0; i < from.pos.length; i += 3) {
    pos[start + i] = from.pos[i] + x;
    pos[start + i + 1] = from.pos[i + 1] + y;
    pos[start + i + 2] = from.pos[i + 2] + z;
  }
  to.color.set(from.color, start);
  to.texture.set(from.texture, at * 8);
  to.limit.set(from.limit, at * 16);
  to.normal.set(from.normal, start);
  to.dark.set(from.dark, at * 4);
}

/**
 * A liquid whose top meets those around it, going by how high it stands at the corners of its block: those at the
 * least x and z, the most z, the most x, and the most of both.
 */
export function sloped(flat: Shape, heights: number[]): Shape {
  const pos = flat.pos.slice();
  const normal = flat.normal.slice();
  for (let quad = 0; quad < flat.count; quad++) {
    const start = quad * 12;
    let moved = false;
    for (let i = start; i < start + 12; i += 3) {
      // At full height there is something on top of it.
      if (pos[i + 1] < 0.01 || pos[i + 1] > 0.99) continue;
      pos[i + 1] = heights[Math.round(pos[i]) * 2 + Math.round(pos[i + 2])];
      moved = true;
    }
    if (!moved) continue;
    const [ax, ay, az] = [3, 4, 5].map((i) => pos[start + i] - pos[start + i - 3]);
    const [bx, by, bz] = [6, 7, 8].map((i) => pos[start + i] - pos[start + i - 6]);
    const across = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
    const length = Math.hypot(...across) || 1;
    for (let i = 0; i < 12; i++) normal[start + i] = across[i % 3] / length;
  }
  return { ...flat, pos, normal };
}
