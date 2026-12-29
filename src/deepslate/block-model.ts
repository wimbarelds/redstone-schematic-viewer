import { glMatrix, mat4, vec3 } from "gl-matrix";
import type { Color } from "./colors";
import type { Cull, Direction } from "./cull";
import { Identifier } from "./identifier";
import { Quad, transformed } from "./quad";
import type { Atlas, BlockModels, UV } from "./resources";

type Axis = "x" | "y" | "z";
type Triple = [number, number, number];

interface Face {
  texture: string;
  uv?: UV;
  cullface?: Direction;
  rotation?: 0 | 90 | 180 | 270;
  tintindex?: number;
}

export interface BlockModelElement {
  from: number[];
  to: number[];
  rotation?:
    | { origin: Triple; axis: Axis; angle: number; rescale?: boolean }
    /** Around more than one axis, x first. */
    | { origin: Triple; angles: Triple };
  faces?: Partial<Record<Direction, Face>>;
  /** Has all faces lit as if they face this way. Dust, torches and plants are as bright as the top of a block. */
  shade_direction_override?: Direction;
}

type Textures = Record<string, string | { sprite: string }>;
type Transform = { rotation?: Triple; translation?: Triple; scale?: Triple };
/** How the model is turned for each way that an item is shown, such as "gui". */
type Display = Record<string, Transform | undefined>;

const FACING: Record<Direction, Triple> = {
  up: [0, 1, 0],
  down: [0, -1, 0],
  north: [0, 0, -1],
  south: [0, 0, 1],
  west: [-1, 0, 0],
  east: [1, 0, 0],
};

/** Which pixel of its texture each side has at a place in the block, unless its model says otherwise. */
const PIXEL_AT: Record<Direction, (pos: Triple) => [number, number]> = {
  up: ([x, , z]) => [x, z],
  down: ([x, , z]) => [x, 16 - z],
  north: ([x, y]) => [16 - x, 16 - y],
  south: ([x, y]) => [x, 16 - y],
  west: ([, y, z]) => [z, 16 - y],
  east: ([, y, z]) => [16 - z, 16 - y],
};
/** The other way around: where in the block a pixel is. */
const PLACE_OF: Record<Direction, (u: number, v: number) => Triple> = {
  up: (u, v) => [u, 16, v],
  down: (u, v) => [u, 0, 16 - v],
  north: (u, v) => [16 - u, 16 - v, 0],
  south: (u, v) => [u, 16 - v, 16],
  west: (u, v) => [0, 16 - v, u],
  east: (u, v) => [16, 16 - v, 16 - u],
};

/** Which pixel of a side to use so that its texture stays straight when the block is turned. */
function straightened(side: Direction, turn: mat4, [u, v]: [number, number]): [number, number] {
  const place = vec3.transformMat4(vec3.create(), PLACE_OF[side](u, v), turn);
  const middle = vec3.transformMat4(vec3.create(), PLACE_OF[side](8, 8), turn);
  const faces = (Object.keys(FACING) as Direction[]).find((to) =>
    FACING[to].every((n, axis) => Math.abs(middle[axis] - 8 - n * 8) < 0.01),
  );
  return PIXEL_AT[faces ?? side]([place[0], place[1], place[2]]);
}

/** Which of the numbers of a UV each corner takes. */
const CORNERS = {
  0: [0, 3, 2, 3, 2, 1, 0, 1],
  90: [2, 3, 2, 1, 0, 1, 0, 3],
  180: [2, 1, 0, 1, 0, 3, 2, 3],
  270: [0, 1, 0, 3, 2, 3, 2, 1],
};

const AXES: Record<Axis, Triple> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

const SQRT2 = 1.41421356237;
const RESCALE: Record<Axis, Triple> = {
  x: [1, SQRT2, SQRT2],
  y: [SQRT2, 1, SQRT2],
  z: [SQRT2, SQRT2, 1],
};

const WHITE: Color = [1, 1, 1];

export class BlockModel {
  elements: BlockModelElement[] | undefined;
  private parent: Identifier | undefined;
  private textures: Textures;
  private display: Display;
  /** Whether it is a flat picture, made of the textures layer0, layer1 and so on. */
  private generated = false;
  /** Whether it is darker in the corners between blocks, which it is if no model says anything about it. */
  private darkens: boolean | undefined;

  constructor(
    textures: Textures = {},
    elements?: BlockModelElement[],
    parent?: Identifier,
    display: Display = {},
  ) {
    this.textures = textures;
    this.elements = elements;
    this.parent = parent;
    this.display = display;
  }

  static fromJson(json: Record<string, any>) {
    const parent = json.parent === undefined ? undefined : Identifier.parse(json.parent);
    const model = new BlockModel(json.textures, json.elements, parent, json.display);
    model.darkens = json.ambientocclusion;
    return model;
  }

  /** How it is turned to be shown as an item in a slot. */
  slotTransform(): mat4 {
    const { translation, rotation, scale } = this.display.gui ?? {};
    const matrix = mat4.create();
    mat4.translate(matrix, matrix, [8, 8, 8]);
    if (translation) mat4.translate(matrix, matrix, translation);
    if (rotation) {
      mat4.rotateX(matrix, matrix, (rotation[0] * Math.PI) / 180);
      mat4.rotateY(matrix, matrix, (rotation[1] * Math.PI) / 180);
      mat4.rotateZ(matrix, matrix, (-rotation[2] * Math.PI) / 180);
    }
    if (scale) mat4.scale(matrix, matrix, scale);
    mat4.translate(matrix, matrix, [-8, -8, -8]);
    return matrix;
  }

  /** `tint` gives the colour of the faces that ask for one, by their `tintindex`. */
  /** With `turn`, the textures stay straight when the block is turned that way. */
  quads(atlas: Atlas, cull: Cull = {}, tint?: (index: number) => Color, turn?: mat4): Quad[] {
    return (this.elements ?? []).flatMap((element) =>
      this.elementQuads(element, atlas, cull, tint, turn),
    );
  }

  private elementQuads(
    { from, to, faces, rotation, shade_direction_override: litAs }: BlockModelElement,
    atlas: Atlas,
    cull: Cull,
    tint?: (index: number) => Color,
    turn?: mat4,
  ): Quad[] {
    const quads: Quad[] = [];
    const [x0, y0, z0] = from;
    const [x1, y1, z1] = to;

    const addFace = (side: Direction, positions: Triple[]) => {
      const face = faces?.[side];
      if (!face?.texture || (face.cullface && cull[face.cullface])) return;
      const { tintindex } = face;
      const color = tint && tintindex !== undefined && tintindex >= 0 ? tint(tintindex) : WHITE;
      const [u0, v0, u1, v1] = atlas.getTextureUV(this.getTexture(face.texture));
      const [du, dv] = [(u1 - u0) / 16, (v1 - v0) / 16];
      const own = positions.map(PIXEL_AT[side]);
      const [us, vs] = [own.map(([u]) => u), own.map(([, v]) => v)];
      const uv = face.uv ?? [Math.min(...us), Math.min(...vs), Math.max(...us), Math.max(...vs)];
      const corners = CORNERS[face.rotation ?? 0];
      const pixels = positions.map((_, i): [number, number] => {
        const pixel: [number, number] = [uv[corners[i * 2]], uv[corners[i * 2 + 1]]];
        return turn ? straightened(side, turn, pixel) : pixel;
      });
      const vertices = positions.map((pos, i) => {
        const texture: [number, number] = [u0 + pixels[i][0] * du, v0 + pixels[i][1] * dv];
        return { pos, texture };
      });
      const limit: UV = [
        u0 + Math.min(...pixels.map(([u]) => u)) * du,
        v0 + Math.min(...pixels.map(([, v]) => v)) * dv,
        u0 + Math.max(...pixels.map(([u]) => u)) * du,
        v0 + Math.max(...pixels.map(([, v]) => v)) * dv,
      ];
      quads.push(new Quad(vertices, color, limit, litAs && FACING[litAs], this.darkens ?? true));
    };

    addFace("up", [
      [x0, y1, z1],
      [x1, y1, z1],
      [x1, y1, z0],
      [x0, y1, z0],
    ]);
    addFace("down", [
      [x0, y0, z0],
      [x1, y0, z0],
      [x1, y0, z1],
      [x0, y0, z1],
    ]);
    addFace("south", [
      [x0, y0, z1],
      [x1, y0, z1],
      [x1, y1, z1],
      [x0, y1, z1],
    ]);
    addFace("north", [
      [x1, y0, z0],
      [x0, y0, z0],
      [x0, y1, z0],
      [x1, y1, z0],
    ]);
    addFace("east", [
      [x1, y0, z1],
      [x1, y0, z0],
      [x1, y1, z0],
      [x1, y1, z1],
    ]);
    addFace("west", [
      [x0, y0, z0],
      [x0, y0, z1],
      [x0, y1, z1],
      [x0, y1, z0],
    ]);

    const matrix = mat4.create();
    if (rotation) {
      const origin = vec3.fromValues(...rotation.origin);
      mat4.translate(matrix, matrix, origin);
      if ("angles" in rotation) {
        const [x, y, z] = rotation.angles;
        mat4.rotateZ(matrix, matrix, glMatrix.toRadian(z));
        mat4.rotateY(matrix, matrix, glMatrix.toRadian(y));
        mat4.rotateX(matrix, matrix, glMatrix.toRadian(x));
      } else {
        const { axis, angle, rescale } = rotation;
        mat4.rotate(matrix, matrix, glMatrix.toRadian(angle), AXES[axis]);
        if (rescale) mat4.scale(matrix, matrix, RESCALE[axis]);
      }
      mat4.translate(matrix, matrix, vec3.negate(origin, origin));
    }
    return transformed(quads, matrix);
  }

  /** The texture that a face means with a name such as "#side". */
  getTexture(name: string): Identifier {
    let found = name.startsWith("#") ? name : `#${name}`;
    while (found.startsWith("#")) {
      const texture = this.textures[found.slice(1)] ?? "";
      found = typeof texture === "string" ? texture : texture.sprite;
    }
    return Identifier.parse(found);
  }

  /** Takes over what it does not say itself from the models it is based on. */
  flatten(models: BlockModels) {
    if (!this.parent) return;
    if (this.parent.toString() === "minecraft:builtin/generated") {
      this.generated = true;
      return;
    }
    const parent = models.getBlockModel(this.parent);
    if (!parent) console.warn(`The model ${this.parent.toString()} does not exist.`);
    this.parent = undefined;
    if (!parent) return;

    parent.flatten(models);
    this.elements ??= parent.elements;
    this.darkens ??= parent.darkens;
    this.textures = { ...parent.textures, ...this.textures };
    const ways = new Set([...Object.keys(parent.display), ...Object.keys(this.display)]);
    this.display = Object.fromEntries(
      [...ways].map((way) => [way, { ...parent.display[way], ...this.display[way] }]),
    );
    this.generated ||= parent.generated;

    if (!this.generated || this.elements?.length) return;
    this.elements = [];
    for (let i = 0; this.textures[`layer${i}`]; i++) {
      const south = { texture: `#layer${i}`, tintindex: i };
      this.elements.push({ from: [0, 0, 0], to: [16, 16, 0], faces: { south } });
    }
  }
}
