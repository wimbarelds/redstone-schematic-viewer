// deepslate only draws single chests, so each half of a double chest is registered as a made-up block.
// A "left" half has its partner clockwise of where it faces, as in the game.

type Json = Record<string, any>;
type Vec = [number, number, number];
type Half = "left" | "right";

export const doubleChestId = (half: Half) => `double_chest_${half}`;
const HALVES: Half[] = ["left", "right"];

/** The faces of a box unwrapped on the 64×64 chest texture at (u, v), the way deepslate maps single chests. */
function faces(u: number, v: number, width: number, height: number, depth: number): Json {
  // Turned half way round, or the tops and bottoms keep their borders on the seam.
  const face = (x: number, y: number, w: number, h: number) => ({
    uv: [x / 4, y / 4, (x + w) / 4, (y + h) / 4],
    rotation: 180,
    texture: "#chest",
  });
  const side = v + depth;
  return {
    east: face(u, side, depth, height),
    south: face(u + depth, side, width, height),
    west: face(u + depth + width, side, depth, height),
    north: face(u + 2 * depth + width, side, width, height),
    down: face(u + depth, v, width, depth),
    up: face(u + depth + width, v, width, depth),
  };
}

/** Modelled facing north, so a left half has its partner to the east. */
function model(half: Half): Json {
  const [x, latch] = half === "left" ? [1, 15] : [0, 0];
  const box = (from: Vec, to: Vec, uv: Json) => ({ from, to, faces: uv });
  return {
    textures: { chest: `minecraft:entity/chest/normal_${half}` },
    elements: [
      box([x, 0, 1], [x + 15, 10, 15], faces(0, 19, 15, 10, 14)),
      box([x, 10, 1], [x + 15, 14, 15], faces(0, 0, 15, 4, 14)),
      box([latch, 7, 0], [latch + 1, 11, 1], faces(0, 0, 1, 4, 1)),
    ],
  };
}

const modelName = (half: Half) => `minecraft:block/${doubleChestId(half)}`;

export const chestModels: Array<[string, Json]> = HALVES.map((h) => [modelName(h), model(h)]);

export const chestDefinitions: Array<[string, Json]> = HALVES.map((half) => {
  const variants = Object.fromEntries(
    ["north", "east", "south", "west"].map((facing, turn) => [
      `facing=${facing}`,
      { model: modelName(half), y: turn * 90 },
    ]),
  );
  return [doubleChestId(half), { variants }];
});
