// What the game draws without a model, such as chests and liquids. For some blocks this comes on top of their model.
import { mat4, type vec3 } from "gl-matrix";
import { BlockModel, type BlockModelElement } from "./block-model";
import type { BlockState } from "./block-state";
import { BlockColors, DYES, type Color } from "./colors";
import type { Cull } from "./cull";
import { transformed, type Quad } from "./quad";
import type { Atlas } from "./resources";
import * as shapes from "./special-shapes";

type Point = [number, number, number];
const CENTRE: Point = [8, 8, 8];

const TO_BLOCKS = mat4.fromScaling(mat4.create(), [0.0625, 0.0625, 0.0625]);

/** Turns or scales quads around a point, which then ends up at `to`. */
function around(
  from: Point,
  quads: Quad[],
  change: (matrix: mat4) => void,
  to: vec3 | Point = from,
): Quad[] {
  const matrix = mat4.create();
  mat4.translate(matrix, matrix, to);
  change(matrix);
  mat4.translate(matrix, matrix, [-from[0], -from[1], -from[2]]);
  return transformed(quads, matrix);
}

const moved = (quads: Quad[], by: Point) =>
  transformed(quads, mat4.fromTranslation(mat4.create(), by));

const drawn = (texture: string, elements: BlockModelElement[], atlas: Atlas, tint?: Color) =>
  new BlockModel({ 0: texture }, elements).quads(atlas, {}, tint && (() => tint));

export const chest = (name: string, atlas: Atlas) =>
  drawn(`entity/chest/${name}`, shapes.CHEST, atlas);

export const shulkerBox = (name: string, atlas: Atlas) =>
  drawn(`entity/shulker/${name}`, shapes.SHULKER_BOX, atlas);

export const conduit = (atlas: Atlas) => drawn("entity/conduit/base", shapes.CONDUIT, atlas);

export const shield = (atlas: Atlas) =>
  drawn("entity/shield/shield_base_nopattern", shapes.SHIELD, atlas);

export const decoratedPot = (atlas: Atlas) =>
  new BlockModel(
    { 0: "entity/decorated_pot/decorated_pot_side", 1: "entity/decorated_pot/decorated_pot_base" },
    shapes.DECORATED_POT,
  ).quads(atlas);

const bannerOf = (elements: BlockModelElement[]) => (colour: string, atlas: Atlas) =>
  drawn("entity/banner/banner_base", elements, atlas, DYES[colour]);
export const banner = bannerOf(shapes.BANNER);
const wallBanner = bannerOf(shapes.WALL_BANNER);

/** The kinds of heads, with how many times as wide as it is high their texture is. */
const HEADS: Record<string, [texture: string, n: number]> = {
  skeleton: ["skeleton/skeleton", 2],
  wither_skeleton: ["skeleton/wither_skeleton", 2],
  zombie: ["zombie/zombie", 1],
  creeper: ["creeper/creeper", 2],
  player: ["player/wide/steve", 1],
};

/** The head of a kind of mob, with its own texture or this one. */
export function head(kind: string, atlas: Atlas, texture?: string): Quad[] {
  if (kind === "dragon") {
    const quads = drawn(`entity/${texture ?? "enderdragon/dragon"}`, shapes.DRAGON_HEAD, atlas);
    const change = (matrix: mat4) => {
      mat4.scale(matrix, matrix, [0.75, 0.75, 0.75]);
      mat4.rotateY(matrix, matrix, Math.PI);
    };
    return around([8, 11.2, 8], quads, change, CENTRE);
  }
  if (kind === "piglin")
    return drawn(`entity/${texture ?? "piglin/piglin"}`, shapes.PIGLIN_HEAD, atlas);
  if (!HEADS[kind]) return [];
  const [own, n] = HEADS[kind];
  return drawn(`entity/${texture ?? own}`, shapes.head(n), atlas);
}

export function copperGolem(name: string, pose: string, atlas: Atlas): Quad[] {
  const part = (elements: BlockModelElement[]) =>
    drawn(`entity/copper_golem/${name}`, elements, atlas);
  const top = part(shapes.GOLEM_HEAD);
  const body = part(shapes.GOLEM_BODY);
  const rightArm = part(shapes.GOLEM_RIGHT_ARM);
  const leftArm = part(shapes.GOLEM_LEFT_ARM);
  const rightLeg = part(shapes.GOLEM_RIGHT_LEG);
  const leftLeg = part(shapes.GOLEM_LEFT_LEG);

  /** Turns a part, first around x, then around y and z. */
  const turn = (quads: Quad[], to: Point, from: Point, x: number, y = 0, z = 0) =>
    around(
      from,
      quads,
      (matrix) => {
        if (x) mat4.rotateX(matrix, matrix, x);
        if (y) mat4.rotateY(matrix, matrix, y);
        if (z) mat4.rotateZ(matrix, matrix, z);
      },
      to,
    );

  if (pose === "sitting")
    return [
      ...moved(body, [0, -5, 2]),
      ...part(shapes.GOLEM_SITTING_BODY),
      ...moved(top, [0, -4, 0]),
      ...turn(rightArm, [0, 5.5, 6.5], [0, 7, 8], 0.61086524),
      ...turn(leftArm, [0, 5.5, 6.5], [0, 7, 8], 0.61086524),
      ...turn(rightLeg, [2.5, 2.5, 2], [2.5, 1, 7.5], Math.PI / 2),
      ...turn(leftLeg, [2.5, 2.5, 2], [2.5, 1, 7.5], Math.PI / 2),
    ];
  if (pose === "running")
    return [
      ...moved(top, [0, 0, -2]),
      ...turn(body, [-8, -8, -8], [-6.4, -7.5, -9.5], -0.120399, 0.0064, -0.0779),
      ...turn(rightArm, [0, 7, 8], [0, 7, 5], -1.003564),
      ...turn(leftArm, [0, 7, 8], [0, 7, 10.25], 0.872665, 0.0535, -0.0449),
      ...turn(rightLeg, [10, 2.5, 4.6], [10.6, 1.5, 7.5], 0.872665),
      ...turn(leftLeg, [6, 2.5, 10], [6.4, 1.5, 8], -0.7854),
    ];
  if (pose === "star")
    return [
      ...top,
      ...body,
      ...turn(rightArm, [11, 10, 8], [13.5, 7, 8], 0, 0, 1.91986),
      ...turn(leftArm, [5, 10, 8], [2.5, 7, 8], 0, 0, -1.91986),
      ...turn(rightLeg, [10.75, 3, 8], [10, 2.5, 8], 0, 0, 0.2618),
      ...turn(leftLeg, [5.25, 3, 8], [6, 2.5, 8], 0, 0, -0.2618),
    ];
  return [...body, ...top, ...rightArm, ...leftArm, ...rightLeg, ...leftLeg];
}

/** How high a liquid stands, by its level: from a source to where it ends, and then falling. */
const HEIGHTS = [14.2, 12.5, 10.5, 9, 7, 5.3, 3.7, 1.9];

function liquid(type: "water" | "lava", level: number, atlas: Atlas, cull: Cull): Quad[] {
  const height = cull.up ? 16 : (HEIGHTS[level] ?? 16);
  const side = { texture: "#flow", tintindex: 0 };
  const faces: BlockModelElement["faces"] = {
    up: { texture: "#still", tintindex: 0, cullface: "up" },
    down: { texture: "#still", tintindex: 0, cullface: "down" },
    north: { ...side, cullface: "north" },
    east: { ...side, cullface: "east" },
    south: { ...side, cullface: "south" },
    west: { ...side, cullface: "west" },
  };
  const textures = { still: `block/${type}_still`, flow: `block/${type}_flow` };
  const model = new BlockModel(textures, [{ from: [0, 0, 0], to: [16, height, 16], faces }]);
  return model.quads(atlas, cull, () => BlockColors[type]?.({}) ?? [1, 1, 1]);
}

/** Radians, for blocks of which the model looks north. */
const FROM_NORTH: Record<string, number> = {
  west: Math.PI / 2,
  south: Math.PI,
  east: (Math.PI * 3) / 2,
};
/** And for those of which it looks south. */
const FROM_SOUTH: Record<string, number> = {
  east: Math.PI / 2,
  north: Math.PI,
  west: (Math.PI * 3) / 2,
};

/** Draws a block that has these properties. */
type Special = (atlas: Atlas, properties: Record<string, string>) => Quad[];

const facing =
  (draw: Special, angles: Record<string, number>): Special =>
  (atlas, properties) =>
    around(CENTRE, draw(atlas, properties), (matrix) =>
      mat4.rotateY(matrix, matrix, angles[properties.facing ?? "south"] ?? 0),
    );

/** For blocks that can be turned in 16 steps. */
const rotationOf = ({ rotation = "0" }: Record<string, string>) =>
  (parseInt(rotation) / 16) * Math.PI * 2;

const skull =
  (kind: string): Special =>
  (atlas, properties) =>
    around(CENTRE, head(kind, atlas), (matrix) =>
      mat4.rotateY(matrix, matrix, rotationOf(properties)),
    );

const TWO_THIRDS: Point = [2 / 3, 2 / 3, 2 / 3];

const SPECIAL: Record<string, Special> = {
  chest: facing((atlas) => chest("normal", atlas), FROM_NORTH),
  ender_chest: facing((atlas) => chest("ender", atlas), FROM_NORTH),
  trapped_chest: facing((atlas) => chest("trapped", atlas), FROM_NORTH),
  decorated_pot: decoratedPot,
  conduit,
  bell: (atlas) =>
    around(CENTRE, drawn("entity/bell/bell_body", shapes.BELL, atlas), (matrix) =>
      mat4.scale(matrix, matrix, [1, -1, -1]),
    ),
  skeleton_skull: skull("skeleton"),
  wither_skeleton_skull: skull("wither_skeleton"),
  zombie_head: skull("zombie"),
  creeper_head: skull("creeper"),
  dragon_head: skull("dragon"),
  piglin_head: skull("piglin"),
  player_head: skull("player"),
};

for (const age of ["", "exposed", "weathered", "oxidized"]) {
  const suffix = age && `_${age}`;
  const golem = facing(
    (atlas, { copper_golem_pose: pose = "standing" }) =>
      copperGolem(`copper_golem${suffix}`, pose, atlas),
    FROM_NORTH,
  );
  const copperChest = facing((atlas) => chest(`copper${suffix}`, atlas), FROM_NORTH);
  for (const waxed of ["", "waxed_"]) {
    const prefix = waxed + (age && `${age}_`);
    SPECIAL[`${prefix}copper_chest`] = copperChest;
    SPECIAL[`${prefix}copper_golem_statue`] = golem;
  }
}

for (const colour of Object.keys(DYES)) {
  SPECIAL[`${colour}_shulker_box`] = (atlas, { facing: side = "up" }) =>
    around(CENTRE, shulkerBox(`shulker_${colour}`, atlas), (matrix) => {
      if (side === "down") mat4.rotateX(matrix, matrix, Math.PI);
      else if (side !== "up") {
        mat4.rotateY(matrix, matrix, FROM_SOUTH[side] ?? 0);
        mat4.rotateX(matrix, matrix, Math.PI / 2);
      }
    });
  SPECIAL[`${colour}_banner`] = (atlas, properties) =>
    around([8, 24, 8], banner(colour, atlas), (matrix) => {
      mat4.rotateY(matrix, matrix, rotationOf(properties));
      mat4.scale(matrix, matrix, TWO_THIRDS);
    });
  SPECIAL[`${colour}_wall_banner`] = (atlas, { facing: side = "south" }) =>
    around(
      [8, 23.2, 8],
      wallBanner(colour, atlas),
      (matrix) => {
        mat4.rotateY(matrix, matrix, FROM_SOUTH[side] ?? 0);
        mat4.scale(matrix, matrix, TWO_THIRDS);
      },
      CENTRE,
    );
}

export function specialQuads(state: BlockState, atlas: Atlas, cull: Cull): Quad[] {
  const { properties } = state;
  const id = state.name.toString().replace("minecraft:", "");
  const quads = SPECIAL[id]?.(atlas, properties) ?? [];
  if (id === "water" || id === "lava")
    quads.push(...liquid(id, parseInt(properties.level ?? "0"), atlas, cull));
  else if (state.isWaterlogged()) quads.push(...liquid("water", 0, atlas, cull));
  return transformed(quads, TO_BLOCKS);
}
