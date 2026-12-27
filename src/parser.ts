import { CARTS } from "./carts";
import { FRAMES, type Frame } from "./frames";
import type { Inventory } from "./items";
import { MOBS } from "./mobs";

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
  /** False if the pointer goes straight through it, to what is behind. */
  interactive?: boolean;
  /** A mob standing in the cell, for example a sheep around a torch. */
  mob?: { id: string; dir: Dir | "" };
}

export interface Note {
  text: string;
  inventory?: Inventory;
}

export interface Kind {
  dirs: string;
  setting?: RegExp;
  optional?: boolean;
}

const HORIZONTAL = "nesw";
const ALL = "neswud";

export const KINDS: Record<string, Kind> = {
  hopper: { dirs: "neswd" },
  // "-" subtracts and "=" compares; add "*" when powered.
  comparator: { dirs: HORIZONTAL, setting: /^[=-]?\*?$/ },
  // The delay, then "=" when locked (the bar across it) and "*" when powered.
  repeater: { dirs: HORIZONTAL, setting: /^[1-4]?=?\*?$/ },
  item_frame: { dirs: ALL, optional: true, setting: /^=[a-z0-9_]+$/ },
  glow_item_frame: { dirs: ALL, optional: true, setting: /^=[a-z0-9_]+$/ },
  redstone_wire: { dirs: "", setting: /^\*(1[0-5]|\d)?$/ },
  // A torch is lit by default (with or without "*"); add "-" when unlit.
  redstone_torch: { dirs: "neswu", setting: /^[-*]?$/ },
  lever: { dirs: ALL, setting: /^\*?$/ },
  stone_button: { dirs: ALL },
  observer: { dirs: ALL },
  piston: { dirs: ALL, setting: /^\*?$/ },
  sticky_piston: { dirs: ALL, setting: /^\*?$/ },
  piston_head: { dirs: ALL, optional: true, setting: /^s?$/ },
  dropper: { dirs: ALL, setting: /^\*?$/ },
  dispenser: { dirs: ALL, setting: /^\*?$/ },
  // The second letter points at the other half of a double chest: "se" faces south, joined east.
  chest: { dirs: HORIZONTAL, optional: true, setting: /^[nesw]?$/ },
  // The second letter is the side that the top faces, for one that crafts up or down.
  crafter: { dirs: ALL, optional: true, setting: /^[neswu]?\*?$/ },
  amethyst_cluster: { dirs: ALL },
  // Rails: e or n for the axis, "ne" style for a curve, "^" to climb towards dir, "*" for powered.
  rail: { dirs: HORIZONTAL, optional: true, setting: /^[ew^]?$/ },
  powered_rail: { dirs: HORIZONTAL, optional: true, setting: /^\^?\*?$/ },
  detector_rail: { dirs: HORIZONTAL, optional: true, setting: /^\^?\*?$/ },
  activator_rail: { dirs: HORIZONTAL, optional: true, setting: /^\^?\*?$/ },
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

/** Is all of what follows the ":" a setting, so without a direction in front of it? */
export const isBareState = (id: string, state: string) =>
  LIQUIDS.has(id)
    ? /^\d/.test(state)
    : FRAMES.has(id)
      ? state.startsWith("=")
      : state.startsWith("*") &&
        (id === "redstone_wire" ||
          id === "crafter" ||
          id === "note_block" ||
          id.endsWith("copper_bulb") ||
          id.endsWith("_trapdoor"));

export function kindOf(id: string): Kind | undefined {
  if (KINDS[id]) return KINDS[id];
  // How far it has flowed: 0 is a source, 7 the end, and 8 and up are falling.
  if (LIQUIDS.has(id)) return { dirs: "", setting: /^(1[0-5]|\d)$/ };
  if (id === "note_block") return { dirs: "", setting: /^\*?$/ };
  if (id.endsWith("copper_bulb")) return { dirs: "", setting: /^\*?$/ };
  if (id.endsWith("_slab")) return { dirs: "ud", optional: true, setting: /^d?$/ };
  if (id.endsWith("_trapdoor")) return { dirs: ALL, optional: true, setting: /^[ud]?\*?$/ };
  // "u" is upside down. How they join in a corner follows from what is next to them.
  if (id.endsWith("_stairs")) return { dirs: HORIZONTAL, optional: true, setting: /^u?$/ };
  if (id.endsWith("_button")) return { dirs: ALL, setting: /^\*?$/ };
  return undefined;
}
