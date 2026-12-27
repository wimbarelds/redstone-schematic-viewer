// The mobs that farms are built around: sheep, frogs, piglins and golems.
import { box, mobDefinition, mobModels } from "./mob-model";
import type { Json, Part, Sheet, Vec } from "./mob-model";
import type { Cell } from "../../language/cell";
import { SHEEP, sheepDefinitions, sheepModels } from "./sheep";

const FROGS = ["cold_frog", "temperate_frog", "warm_frog"];
/** The width and height that the game gives a mob. */
const SIZES: Record<string, [width: number, height: number]> = {
  iron_golem: [1.4, 2.7],
  copper_golem: [0.49, 0.98],
  piglin: [0.6, 1.95],
};
const OTHERS = Object.keys(SIZES);
export const MOBS = new Set([...SHEEP, ...FROGS, ...OTHERS]);

/** A box as the game describes it: x runs from the right to the left of the mob, and y down from 24 to the ground. */
const part = (skin: Part["skin"], size: Vec, [x, y, z]: Vec, more: Partial<Part> = {}): Part => ({
  skin,
  size,
  from: [-(x + size[0]), 24 - (y + size[1]), z],
  ...more,
});

const frogSheet: Sheet = [48, 48];
const frog = [
  part([3, 1], [7, 3, 9], [-3.5, 20, -4]),
  // Just off the body, which it overlaps.
  part([0, 13], [7, 3, 9], [-3.5, 18, -4], { grow: 0.02 }),
  // Eyes
  part([0, 0], [3, 2, 3], [-3.5, 16, -3]),
  part([0, 5], [3, 2, 3], [0.5, 16, -3]),
  // Arms and hands
  part([0, 38], [2, 3, 3], [-5, 21, -3.5]),
  part([0, 32], [2, 3, 3], [3, 21, -3.5]),
  part([2, 40], [8, 0, 8], [-8, 23.98, -7.5]),
  part([18, 40], [8, 0, 8], [0, 23.98, -7.5]),
  // Legs and feet
  part([0, 25], [3, 3, 4], [-5.5, 21, 2]),
  part([14, 25], [3, 3, 4], [2.5, 21, 2]),
  part([18, 32], [8, 0, 8], [-9.5, 23.96, 0]),
  part([2, 32], [8, 0, 8], [1.5, 23.96, 0]),
].map((piece) => box(piece, frogSheet));

const golemSheet: Sheet = [128, 128];
const golem = [
  // Head and nose
  part([0, 0], [8, 10, 8], [-4, -19, -7.5]),
  part([24, 0], [2, 4, 2], [-1, -12, -9.5]),
  // Chest and waist
  part([0, 40], [18, 12, 11], [-9, -9, -6]),
  part([0, 70], [9, 5, 6], [-4.5, 3, -3], { grow: 0.5 }),
  // Arms
  part([60, 21], [4, 30, 6], [-13, -9.5, -3]),
  part([60, 58], [4, 30, 6], [9, -9.5, -3]),
  // Legs
  part([37, 0], [6, 16, 5], [-7.5, 8, -3]),
  part([60, 0], [6, 16, 5], [1.5, 8, -3], { mirror: true }),
].map((piece) => box(piece, golemSheet));

const smallSheet: Sheet = [64, 64];
const copperGolem = [
  // Head, nose and lightning rod
  part([0, 0], [8, 5, 10], [-4, 8, -5], { grow: 0.015 }),
  part([56, 0], [2, 3, 2], [-1, 11, -6]),
  part([37, 8], [2, 4, 2], [-1, 4, -1], { grow: -0.015 }),
  part([37, 0], [4, 4, 4], [-2, 0, -2], { grow: -0.015 }),
  part([0, 15], [8, 6, 6], [-4, 13, -3]),
  // Arms and legs
  part([36, 16], [3, 10, 4], [-7, 12, -2]),
  part([50, 16], [3, 10, 4], [4, 12, -2]),
  part([0, 27], [4, 5, 4], [-4, 19, -2]),
  part([16, 27], [4, 5, 4], [0, 19, -2]),
].map((piece) => box(piece, smallSheet));
// They light up in game, and have a texture of their own.
const copperEyes = box(part([0, 0], [8, 5, 10], [-4, 8, -5], { grow: 0.03 }), smallSheet, "#eyes");

const piglin = [
  // Head, snout, tusks and ears
  part([0, 0], [10, 8, 8], [-5, -8, -4]),
  part([31, 1], [4, 4, 1], [-2, -4, -5]),
  part([2, 4], [1, 2, 1], [2, -2, -5]),
  part([2, 0], [1, 2, 1], [-3, -2, -5]),
  part([51, 6], [1, 5, 4], [4.5, -6, -2], { tilt: { origin: [-4.5, 30, 0], angle: -30 } }),
  part([39, 6], [1, 5, 4], [-5.5, -6, -2], { tilt: { origin: [4.5, 30, 0], angle: 30 } }),
  // Body, arms and legs, each with the clothes over it
  ...(
    [
      [
        [16, 16],
        [16, 32],
        [8, 12, 4],
        [-4, 0, -2],
      ],
      [
        [40, 16],
        [40, 32],
        [4, 12, 4],
        [-8, 0, -2],
      ],
      [
        [32, 48],
        [48, 48],
        [4, 12, 4],
        [4, 0, -2],
      ],
      [
        [0, 16],
        [0, 32],
        [4, 12, 4],
        [-3.9, 12, -2],
      ],
      [
        [16, 48],
        [0, 48],
        [4, 12, 4],
        [-0.1, 12, -2],
      ],
    ] as Array<[Part["skin"], Part["skin"], Vec, Vec]>
  ).flatMap(([skin, clothes, size, at]) => [
    part(skin, size, at),
    part(clothes, size, at, { grow: 0.25 }),
  ]),
].map((piece) => box(piece, smallSheet));

export const allMobModels: Array<[string, Json]> = [
  ...sheepModels,
  ...FROGS.flatMap((id) =>
    mobModels(id, { skin: `minecraft:entity/frog/frog_${id.replace("_frog", "")}` }, frog),
  ),
  ...mobModels("iron_golem", { skin: "minecraft:entity/iron_golem/iron_golem" }, golem),
  ...mobModels(
    "copper_golem",
    {
      skin: "minecraft:entity/copper_golem/copper_golem",
      eyes: "minecraft:entity/copper_golem/copper_golem_eyes",
    },
    [...copperGolem, copperEyes],
  ),
  ...mobModels("piglin", { skin: "minecraft:entity/piglin/piglin" }, piglin),
];

export const allMobDefinitions: Array<[string, Json]> = [
  ...sheepDefinitions,
  ...[...FROGS, ...OTHERS].map((id): [string, Json] => [id, mobDefinition(id)]),
];

export const mobSize = (id: string) => SIZES[id] ?? (SHEEP.has(id) ? [0.9, 1.3] : [0.5, 0.5]);

/** How many pixels a mob is lifted by the block that it stands on in its own cell, such as a closed trapdoor or a chest. */
export function liftOf(cell: Cell, properties: Record<string, string>): string {
  if (cell.id.endsWith("_carpet")) return "1";
  if (cell.id.endsWith("chest")) return "14";
  if (cell.id.endsWith("_slab") && properties.type === "bottom") return "8";
  const closed = properties.open !== "true" && properties.half === "bottom";
  return cell.id.endsWith("_trapdoor") && closed ? "3" : "0";
}
