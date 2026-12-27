// Mobs are entities in game, and only blocks are drawn. They are therefore registered as made-up blocks, with
// models that are put together from the same boxes as in game.

export type Json = Record<string, any>;
export type Vec = [number, number, number];

/**
 * A box of a body, facing north, with its middle at x = z = 0. `size` is that of its texture, which is laid out
 * from `skin`; `grow` makes the box larger without changing the texture, as for the wool of a sheep.
 */
export interface Part {
  skin: [u: number, v: number];
  size: Vec;
  from: Vec;
  grow?: number;
  /** The texture of the body is that of an animal standing upright. */
  lying?: boolean;
  /** The texture is that of the other side of the body. */
  mirror?: boolean;
  /** Turned around the axis from its front to its back, through this point. */
  tilt?: { origin: Vec; angle: number };
}

/** The size of a texture, in pixels. */
export type Sheet = [width: number, height: number];

export function box(
  { skin: [u, v], size: [w, h, d], from, grow = 0, lying, mirror, tilt }: Part,
  [sheetWidth, sheetHeight]: Sheet,
  texture = "#skin",
  tinted = false,
): Json {
  const face = (x: number, y: number, width: number, height: number, rotation = 0) => {
    // UV coordinates go from 0 to 16.
    const [x1, x2] = [u + x, u + x + width].map((n) => (n * 16) / sheetWidth);
    const [y1, y2] = [v + y, v + y + height].map((n) => (n * 16) / sheetHeight);
    return {
      uv: mirror ? [x2, y1, x1, y2] : [x1, y1, x2, y2],
      texture,
      ...(rotation && { rotation }),
      ...(tinted && { tintindex: 0 }),
    };
  };
  const top = face(d, 0, w, d, lying ? 0 : 180);
  // Hands and feet can be flat, and are only seen from above.
  if (h === 0) return { from: middle(from), to: middle(from, [w, h, d]), faces: { up: top } };
  const bottom = face(d + w, 0, w, d);
  const right = face(mirror ? d + w : 0, d, d, h, lying ? 90 : 0);
  const front = face(d, d, w, h, lying ? 180 : 0);
  const left = face(mirror ? 0 : d + w, d, d, h, lying ? 270 : 0);
  const back = face(d + w + d, d, w, h);
  return {
    from: middle(from, [-grow, -grow, -grow]),
    to: middle(from, lying ? [w + grow, d + grow, h + grow] : [w + grow, h + grow, d + grow]),
    ...(tilt && { rotation: { origin: middle(tilt.origin), axis: "z", angle: tilt.angle } }),
    faces: lying
      ? { north: top, south: bottom, east: right, west: left, down: front, up: back }
      : { up: top, down: bottom, east: right, north: front, west: left, south: back },
  };
}

const middle = (from: Vec, add: Vec = [0, 0, 0]) =>
  from.map((n, i) => n + add[i]! + (i === 1 ? 0 : 8));

/** How many pixels a mob can stand above the floor of its cell, on what shares the cell with it. */
const LIFTS = [0, 1, 3, 8, 14];

const lifted = (elements: Json[], lift: number) =>
  elements.map(({ from, to, rotation, ...element }) => {
    const up = ([x, y, z]: Vec) => [x, y + lift, z];
    return {
      ...element,
      from: up(from),
      to: up(to),
      ...(rotation && { rotation: { ...rotation, origin: up(rotation.origin) } }),
    };
  });

/** The models of a mob that faces north, one for each height. */
export const mobModels = (name: string, textures: Json, elements: Json[]) =>
  LIFTS.map((lift): [string, Json] => [
    `minecraft:block/${name}_${lift}`,
    { textures, elements: lifted(elements, lift) },
  ]);

export function mobDefinition(name: string): Json {
  const variants = LIFTS.flatMap((lift) =>
    ["north", "east", "south", "west"].map((facing, turn) => [
      `facing=${facing},lift=${lift}`,
      { model: `minecraft:block/${name}_${lift}`, y: turn * 90 },
    ]),
  );
  return { variants: Object.fromEntries(variants) };
}
