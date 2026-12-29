// A boat of each kind of wood, such as oak_boat. Mobs cannot get out of one, so farms use them to keep mobs in place.
import { box, jointed, mobDefinition, mobModels } from "./mob-model";
import type { Json, Part, Sheet, Vec } from "./mob-model";

const WOODS = [
  "oak",
  "spruce",
  "birch",
  "jungle",
  "acacia",
  "dark_oak",
  "mangrove",
  "cherry",
  "pale_oak",
  "poplar",
];
export const BOATS = new Set(WOODS.map((wood) => `${wood}_boat`));

const sheet: Sheet = [128, 64];
const HALF = Math.PI;
const QUARTER = HALF / 2;

/** The bottom of a boat is lower than where the game puts that of a mob. */
const board = (skin: Part["skin"], size: Vec, from: Vec, [x, y, z]: Vec, turn: Vec) =>
  jointed(skin, size, from, [x, y + 18, z], turn);

/** An oar, in two parts. */
const paddle = (skin: Part["skin"], at: Vec, turn: Vec) => [
  board(skin, [2, 2, 18], [-1, 0, -5], at, turn),
  board(skin, [1, 6, 7], [at[2] > 0 ? -1.001 : 0.001, -3, 8], at, turn),
];

// It faces west.
const boat = [
  board([0, 0], [28, 16, 3], [-14, -9, -3], [0, 3, 1], [QUARTER, 0, 0]),
  board([0, 19], [18, 6, 2], [-13, -7, -1], [-15, 4, 4], [0, -QUARTER, 0]),
  board([0, 27], [16, 6, 2], [-8, -7, -1], [15, 4, 0], [0, QUARTER, 0]),
  board([0, 35], [28, 6, 2], [-14, -7, -1], [0, 4, -9], [0, HALF, 0]),
  board([0, 43], [28, 6, 2], [-14, -7, -1], [0, 4, 9], [0, 0, 0]),
  ...paddle([62, 0], [3, -5, 9], [-0.6545, 0.6608, 0.1963]),
  ...paddle([62, 20], [3, -5, -9], [-0.6545, HALF - 0.6608, 0.1963]),
].map((piece) => box(piece, sheet));

export const boatModels = WOODS.flatMap((wood) =>
  mobModels(`${wood}_boat`, { skin: `minecraft:entity/boat/${wood}` }, boat),
);

export const boatDefinitions = [...BOATS].map((id): [string, Json] => [
  id,
  mobDefinition(id, [], "west"),
]);
