import { CARTS } from "../minecraft/models/carts";
import { FRAMES, type Frame } from "../minecraft/models/frames";
import type { Inventory } from "../minecraft/items";
import { MOBS } from "../minecraft/models/mobs";

export type View = "side" | "top";
export type Dir = "n" | "e" | "s" | "w" | "u" | "d";

export interface Cell {
  id: string;
  dir: Dir | "";
  setting: string;
  notes: number[];
  token: string;
  /** Optional raw Minecraft blockstate property overrides, e.g. `Cb[lit=true]`. */
  rawProps?: Record<string, string>;
  /** A minecart sharing the cell, standing on the rail that the rest of the cell describes. */
  cart?: { id: string; dir: Dir | "" };
  /** An item frame sharing the cell, hanging on a neighbouring block. */
  frame?: Frame;
  /** True if the pointer goes straight through it, to what is behind. */
  locked?: boolean;
  /** True if it only shows the outline of a shape, so that it is not a block to collect. */
  sample?: boolean;
  /** A mob standing in the cell, for example a sheep around a torch. */
  mob?: { id: string; dir: Dir | "" };
  /** The mobs in the boat of this cell, the first of them in front. */
  passengers?: string[];
}

export interface Note {
  text: string;
  inventory?: Inventory;
  /** The mobs in a boat. */
  passengers?: string[];
  /** The same note where it was first used, if what is in it is different here. */
  first?: Note;
}

export interface Kind {
  dirs: string;
  setting?: RegExp;
  /** What the setting can be, for when it is written wrong. */
  help?: string;
  optional?: boolean;
}

const HORIZONTAL = "nesw";
const ALL = "neswud";
const IS_POWERED = { setting: /^\*?$/, help: '"*" for powered' };
const FRAMED = { setting: /^=[a-z0-9_]+$/, help: 'an item after "=", as in "n=clock"' };
const RAIL = { setting: /^\^?\*?$/, help: '"^" to climb and "*" for powered' };

export const KINDS: Record<string, Kind> = {
  // A hopper is on by default; add "-" when redstone holds it still.
  hopper: { dirs: "neswd", setting: /^-?$/, help: '"-" for disabled' },
  // "-" subtracts and "=" compares; add "*" when powered.
  comparator: {
    dirs: HORIZONTAL,
    setting: /^[=-]?\*?$/,
    help: '"-" to subtract, "=" to compare and "*" for powered',
  },
  // The delay, then "=" when locked (the bar across it) and "*" when powered.
  repeater: {
    dirs: HORIZONTAL,
    setting: /^[1-4]?=?\*?$/,
    help: 'a delay from 1 to 4, "=" for locked and "*" for powered, as in "e2=*"',
  },
  item_frame: { dirs: ALL, optional: true, ...FRAMED },
  glow_item_frame: { dirs: ALL, optional: true, ...FRAMED },
  redstone_wire: {
    dirs: "",
    setting: /^\*(1[0-5]|\d)?$/,
    help: '"*" for powered, with a strength up to 15 after it, as in "*7"',
  },
  // A torch is lit by default (with or without "*"); add "-" when unlit.
  redstone_torch: { dirs: "neswu", setting: /^[-*]?$/, help: '"-" for unlit' },
  lever: { dirs: ALL, ...IS_POWERED },
  observer: { dirs: ALL },
  piston: { dirs: ALL, ...IS_POWERED },
  sticky_piston: { dirs: ALL, ...IS_POWERED },
  piston_head: { dirs: ALL, optional: true, setting: /^s?$/, help: '"s" for sticky' },
  dropper: { dirs: ALL, ...IS_POWERED },
  dispenser: { dirs: ALL, ...IS_POWERED },
  // The second letter points at the other half of a double chest: "se" faces south, joined east.
  chest: {
    dirs: HORIZONTAL,
    optional: true,
    setting: /^[nesw]?$/,
    help: 'the side where its other half is, as in "se"',
  },
  // The second letter is the side that the top faces, for one that crafts up or down.
  crafter: {
    dirs: ALL,
    optional: true,
    setting: /^[neswu]?\*?$/,
    help: 'the side that its top faces and "*" for powered',
  },
  amethyst_cluster: { dirs: ALL },
  // Which way it points, and which way it moves things.
  pointed_dripstone: { dirs: "ud", optional: true },
  bubble_column: { dirs: "ud", optional: true },
  // Rails: e or n for the axis, "ne" style for a curve, "^" to climb towards dir, "*" for powered.
  rail: {
    dirs: HORIZONTAL,
    optional: true,
    setting: /^[ew^]?$/,
    help: '"^" to climb, or e or w for a curve, as in "ne"',
  },
  powered_rail: { dirs: HORIZONTAL, optional: true, ...RAIL },
  detector_rail: { dirs: HORIZONTAL, optional: true, ...RAIL },
  activator_rail: { dirs: HORIZONTAL, optional: true, ...RAIL },
  ...Object.fromEntries(
    [...CARTS, ...MOBS].map((id) => [id, { dirs: HORIZONTAL, optional: true }]),
  ),
};

const NAMES: Record<string, string> = {
  n: "north",
  e: "east",
  s: "south",
  w: "west",
  u: "up",
  d: "down",
};

/** The game's name for how a crafter is turned: the side it crafts towards, then the side its top faces. */
export function crafterOrientation(dir: string, setting: string): string {
  const front = dir || "s";
  const top = "ud".includes(front) ? setting.match(/^[nesw]/)?.[0] || "n" : "u";
  return `${NAMES[front]}_${NAMES[top]}`;
}

/** The shortest way to write an orientation, such as "ue", "e" for "east_up" and "u" for "up_north". */
export function crafterLetters(orientation: string): string {
  const [front = "", top = ""] = orientation.split("_").map((name) => name.charAt(0));
  return top === "u" || top === "n" ? front : front + top;
}

export const LIQUIDS = new Set(["water", "lava"]);

/** Chests that join to one beside them. An ender chest does not. */
export const isChest = (id: string) =>
  id === "chest" || id === "trapped_chest" || id.endsWith("copper_chest");

/** Blocks without a direction, which "*" lights or powers. */
const isOnOrOff = (id: string) =>
  id === "note_block" || id === "redstone_lamp" || id.endsWith("copper_bulb");

/** Is all of what follows the ":" a setting, so without a direction in front of it? */
export const isBareState = (id: string, state: string) =>
  LIQUIDS.has(id)
    ? /^\d/.test(state)
    : FRAMES.has(id)
      ? state.startsWith("=")
      : id === "hopper"
        ? // With its direction between brackets, as that can be a formula.
          state.startsWith("-")
        : state.startsWith("*") &&
          (id === "redstone_wire" || id === "crafter" || isOnOrOff(id) || id.endsWith("_trapdoor"));

export function kindOf(id: string): Kind | undefined {
  if (KINDS[id]) return KINDS[id];
  // How far it has flowed: 0 is a source, 7 the end, and 8 and up are falling.
  if (LIQUIDS.has(id)) return { dirs: "", setting: /^(1[0-5]|\d)$/ };
  if (isChest(id)) return KINDS.chest;
  if (isOnOrOff(id)) return { dirs: "", setting: /^\*?$/, help: '"*" for on' };
  if (id.endsWith("_slab"))
    return { dirs: "ud", optional: true, setting: /^d?$/, help: '"u", "d" or "ud"' };
  if (id.endsWith("_trapdoor"))
    return {
      dirs: ALL,
      optional: true,
      setting: /^[ud]?\*?$/,
      help: '"u" or "d" for its half and "*" for open',
    };
  // "u" is upside down. How they join in a corner follows from what is next to them.
  if (id.endsWith("_stairs"))
    return { dirs: HORIZONTAL, optional: true, setting: /^u?$/, help: '"u" for upside down' };
  if (id.endsWith("_button")) return { dirs: ALL, ...IS_POWERED };
  return undefined;
}
