// The mobs that farms are built around, such as sheep, frogs and golems, and the boats that hold them in place.
import { BOATS, boatDefinitions, boatModels } from "./boats";
import { box, jointed, mobDefinition, mobModels, part } from "./mob-model";
import type { Json, Part, Sheet, Vec } from "./mob-model";
import type { Cell } from "../../language/cell";
import { SHEEP, sheepDefinitions, sheepModels } from "./sheep";

const FROGS = ["cold_frog", "temperate_frog", "warm_frog"];
/** The width and height that the game gives a mob. */
const SIZES: Record<string, [width: number, height: number]> = {
  iron_golem: [1.4, 2.7],
  copper_golem: [0.49, 0.98],
  piglin: [0.6, 1.95],
  zombie: [0.6, 1.95],
  armadillo: [0.7, 0.65],
  // Rolled up, which the game calls scared.
  scared_armadillo: [0.7, 0.65],
};
const OTHERS = Object.keys(SIZES);
/** The ones that sit down in a boat. The others stand in it. */
const SITTING = new Set(["piglin", "zombie"]);
/** The ones with a head that stands out, which an icon can show by itself. */
const HEADS = new Set([...SHEEP, "copper_golem", "piglin", "zombie"]);
export const MOBS = new Set([...SHEEP, ...FROGS, ...OTHERS, ...BOATS]);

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

/** The legs of a mob that walks upright: how they are turned at the hips when it stands, and when it sits. */
const STANDING: [right: Vec, left: Vec] = [
  [0, 0, 0],
  [0, 0, 0],
];
const SEATED: typeof STANDING = [
  [-1.4137, 0.3142, 0.0785],
  [-1.4137, -0.3142, -0.0785],
];

const piglin = (legs: typeof STANDING) => {
  const trunk: Vec = [8, 12, 4];
  const limb: Vec = [4, 12, 4];
  const pieces = [
    // Head, snout, tusks and ears
    part([0, 0], [10, 8, 8], [-5, -8, -4]),
    part([31, 1], [4, 4, 1], [-2, -4, -5]),
    part([2, 4], [1, 2, 1], [2, -2, -5]),
    part([2, 0], [1, 2, 1], [-3, -2, -5]),
    jointed([51, 6], [1, 5, 4], [0, 0, -2], [4.5, -6, 0], [0, 0, -Math.PI / 6]),
    jointed([39, 6], [1, 5, 4], [-1, 0, -2], [-4.5, -6, 0], [0, 0, Math.PI / 6]),
  ];
  // Body, arms and legs, each with the clothes over it
  const dressed = (skin: Part["skin"], clothes: Part["skin"], make: (at: Part["skin"]) => Part) =>
    pieces.push(make(skin), { ...make(clothes), grow: 0.25 });
  dressed([16, 16], [16, 32], (at) => part(at, trunk, [-4, 0, -2]));
  dressed([40, 16], [40, 32], (at) => part(at, limb, [-8, 0, -2]));
  dressed([32, 48], [48, 48], (at) => part(at, limb, [4, 0, -2]));
  dressed([0, 16], [0, 32], (at) => jointed(at, limb, [-2, 0, -2], [-1.9, 12, 0], legs[0]));
  dressed([16, 48], [0, 48], (at) => jointed(at, limb, [-2, 0, -2], [1.9, 12, 0], legs[1]));
  return pieces.map((piece) => box(piece, smallSheet));
};

const zombie = (legs: typeof STANDING) =>
  [
    part([0, 0], [8, 8, 8], [-4, -8, -4]),
    part([16, 16], [8, 12, 4], [-4, 0, -2]),
    // It holds its arms out in front.
    jointed([40, 16], [4, 12, 4], [-3, -2, -2], [-5, 2, 0], [-1.3963, -0.1, 0]),
    jointed([40, 16], [4, 12, 4], [-1, -2, -2], [5, 2, 0], [-1.3963, 0.1, 0], { mirror: true }),
    jointed([0, 16], [4, 12, 4], [-2, 0, -2], [-1.9, 12, 0], legs[0]),
    jointed([0, 16], [4, 12, 4], [-2, 0, -2], [1.9, 12, 0], legs[1], { mirror: true }),
  ].map((piece) => box(piece, smallSheet));

const armadillo = [
  // Body and shell
  part([0, 40], [8, 8, 12], [-4, 14, -6]),
  part([0, 20], [8, 8, 12], [-4, 14, -6], { grow: 0.3 }),
  // Tail, head and ears
  jointed([44, 53], [1, 6, 1], [-0.5, -0.0865, 0.0933], [0, 18, 5], [0.5061, 0, 0]),
  jointed([43, 15], [3, 5, 2], [-1.5, -1, -1], [0, 19, -7], [-0.3927, 0, 0]),
  jointed([43, 10], [2, 5, 0], [-2, -3, 0], [-1.5, 18, -7.6], [0.1886, -0.3864, -0.0718]),
  jointed([47, 10], [2, 5, 0], [0, -3, 0], [1.5, 18, -7.6], [0.1886, 0.3864, 0.0718]),
  // Legs
  part([51, 31], [2, 3, 2], [-3, 21, 3]),
  part([42, 31], [2, 3, 2], [1, 21, 3]),
  part([51, 43], [2, 3, 2], [-3, 21, -5]),
  part([42, 43], [2, 3, 2], [1, 21, -5]),
].map((piece) => box(piece, smallSheet));
const rolledUp = [box(part([0, 0], [10, 10, 10], [-5, 14, -6]), smallSheet)];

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
    { head: [...copperGolem.slice(0, 4), copperEyes] },
  ),
  ...mobModels("piglin", { skin: "minecraft:entity/piglin/piglin" }, piglin(STANDING), {
    seated: piglin(SEATED),
    head: piglin(STANDING).slice(0, 6),
  }),
  ...mobModels("zombie", { skin: "minecraft:entity/zombie/zombie" }, zombie(STANDING), {
    seated: zombie(SEATED),
    head: zombie(STANDING).slice(0, 1),
  }),
  ...mobModels("armadillo", { skin: "minecraft:entity/armadillo/armadillo" }, armadillo),
  ...mobModels("scared_armadillo", { skin: "minecraft:entity/armadillo/armadillo" }, rolledUp),
  ...boatModels,
];

export const allMobDefinitions: Array<[string, Json]> = [
  ...sheepDefinitions,
  ...[...FROGS, ...OTHERS].map((id): [string, Json] => [
    id,
    mobDefinition(id, [
      ...(SITTING.has(id) ? ["seated" as const] : []),
      ...(HEADS.has(id) ? ["head" as const] : []),
    ]),
  ]),
  ...boatDefinitions,
];

/** What an icon of the face of a mob is made with. A mob whose head does not stand out is shown whole. */
export const headOf = (id: string): Record<string, string> => ({
  facing: "south",
  ...(HEADS.has(id) && { head: "true" }),
});

export const mobSize = (id: string) =>
  SIZES[id] ?? (SHEEP.has(id) ? [0.9, 1.3] : BOATS.has(id) ? [1.375, 0.5625] : [0.5, 0.5]);

/** Animals sit further to the front than others, and sideways, if there are two in a boat. */
const isAnimal = (id: string) =>
  SHEEP.has(id) || FROGS.includes(id) || id === "armadillo" || id === "scared_armadillo";

/** Whether the game lets a mob into a boat. */
export const fitsInBoat = (id: string) =>
  MOBS.has(id) && !BOATS.has(id) && mobSize(id)[0]! < mobSize("oak_boat")[0]!;

/** The boat in a cell, which can share it with a block. */
export const boatOf = ({ id, mob }: Cell) => [id, mob?.id].find((each) => each && BOATS.has(each));

/** How many pixels a mob is lifted by the block that it stands on in its own cell, such as a closed trapdoor or a chest. */
export function liftOf(cell: Cell, properties: Record<string, string>): number {
  if (cell.id.endsWith("_carpet")) return 1;
  if (cell.id.endsWith("campfire")) return 7;
  if (cell.id.endsWith("chest")) return 14;
  if (cell.id.endsWith("_slab") && properties.type === "bottom") return 8;
  const closed = properties.open !== "true" && properties.half === "bottom";
  return cell.id.endsWith("_trapdoor") && closed ? 3 : 0;
}

const AROUND = ["north", "east", "south", "west"];

/** Where the passengers of a boat are, as the game has it: the first one is in front. */
export const seatsIn = (passengers: string[], facing: string, lift: number) =>
  passengers.map((id, i): [id: string, properties: Record<string, string>] => {
    const sits = SITTING.has(id);
    const properties = {
      facing,
      lift: String(lift + (sits ? -8.2 : 3)),
      ...(sits && { seated: "true" }),
    };
    if (passengers.length === 1) return [id, properties];
    const forward = (isAnimal(id) ? [6.4, -6.4] : [3.2, -9.6])[i]!;
    const way = AROUND.indexOf(facing);
    const [east, south] = [
      [0, -forward],
      [forward, 0],
      [0, forward],
      [-forward, 0],
    ][way]!;
    const turned = isAnimal(id) ? AROUND[(way + (i === 0 ? 1 : 3)) % 4]! : facing;
    return [id, { ...properties, facing: turned, east: String(east), south: String(south) }];
  });

/** How far a mob is from the middle of the floor of its cell, in blocks. */
export const mobOffset = ({ east = "0", lift = "0", south = "0" }: Record<string, string>) =>
  [east, lift, south].map((pixels) => Number(pixels) / 16) as Vec;
