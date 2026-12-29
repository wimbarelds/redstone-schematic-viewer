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
  /** Turned around this point, by so many degrees around the x, y and z axes. */
  turn?: { origin: Vec; angles: Vec };
}

/** The size of a texture, in pixels. */
export type Sheet = [width: number, height: number];

/** A box as the game describes it: x runs from the right to the left of the mob, and y down from 24 to the ground. */
export const part = (
  skin: Part["skin"],
  size: Vec,
  [x, y, z]: Vec,
  more: Partial<Part> = {},
): Part => ({
  skin,
  size,
  from: [-(x + size[0]), 24 - (y + size[1]), z],
  ...more,
});

/** A box that the game describes from a joint, such as a shoulder, around which it is turned (in radians). */
export const jointed = (
  skin: Part["skin"],
  size: Vec,
  [x, y, z]: Vec,
  joint: Vec,
  [turnX, turnY, turnZ]: Vec,
  more: Partial<Part> = {},
): Part => {
  const degrees = (angle: number) => (angle * 180) / Math.PI;
  return part(skin, size, [joint[0] + x, joint[1] + y, joint[2] + z], {
    turn: {
      origin: [-joint[0], 24 - joint[1], joint[2]],
      angles: [-degrees(turnX), -degrees(turnY), degrees(turnZ)],
    },
    ...more,
  });
};

export function box(
  { skin: [u, v], size: [w, h, d], from, grow = 0, lying, mirror, turn }: Part,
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
    ...(turn && { rotation: { ...turn, origin: middle(turn.origin) } }),
    faces: lying
      ? { north: top, south: bottom, east: right, west: left, down: front, up: back }
      : { up: top, down: bottom, east: right, north: front, west: left, south: back },
  };
}

const middle = (from: Vec, add: Vec = [0, 0, 0]) =>
  from.map((n, i) => n + add[i]! + (i === 1 ? 0 : 8));

/** The ways that a mob can be shown other than as it stands: sitting in a boat, or only its head. */
export interface Poses {
  seated?: Json[];
  head?: Json[];
}

/** The models of a mob that faces north. */
export const mobModels = (
  name: string,
  textures: Json,
  elements: Json[],
  poses: Poses = {},
): Array<[string, Json]> => [
  [`minecraft:block/${name}`, { textures, elements }],
  ...Object.entries(poses).map(([pose, boxes]): [string, Json] => [
    `minecraft:block/${name}_${pose}`,
    { textures, elements: boxes },
  ]),
];

/** `front` is where the model faces: north, unless it is turned a quarter to the left. */
export function mobDefinition(
  name: string,
  poses: Array<keyof Poses> = [],
  front: "north" | "west" = "north",
): Json {
  const variants = ["north", "east", "south", "west"].flatMap((facing, turn) => {
    const model = `minecraft:block/${name}`;
    const y = ((turn + (front === "west" ? 1 : 0)) % 4) * 90;
    return [
      ...poses.map((pose) => [`facing=${facing},${pose}=true`, { model: `${model}_${pose}`, y }]),
      [`facing=${facing}`, { model, y }],
    ];
  });
  return { variants: Object.fromEntries(variants) };
}
