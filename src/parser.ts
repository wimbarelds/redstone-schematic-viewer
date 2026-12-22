import { CARTS } from "./carts";
import type { Frame } from "./frames";
import type { Inventory } from "./items";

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
  repeater: { dirs: HORIZONTAL, setting: /^[1-4]?$/ },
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
  crafter: { dirs: ALL, optional: true, setting: /^\*?$/ },
  amethyst_cluster: { dirs: ALL },
  // Rails: e or n for the axis, "ne" style for a curve, "^" to climb towards dir, "*" for powered.
  rail: { dirs: HORIZONTAL, optional: true, setting: /^[ew^]?$/ },
  powered_rail: { dirs: HORIZONTAL, optional: true, setting: /^\^?\*?$/ },
  detector_rail: { dirs: HORIZONTAL, optional: true, setting: /^\^?\*?$/ },
  activator_rail: { dirs: HORIZONTAL, optional: true, setting: /^\^?\*?$/ },
  ...Object.fromEntries([...CARTS].map((id) => [id, { dirs: HORIZONTAL, optional: true }])),
};

export function kindOf(id: string): Kind | undefined {
  if (KINDS[id]) return KINDS[id];
  if (id === "note_block") return { dirs: "", setting: /^\*?$/ };
  if (id.endsWith("copper_bulb")) return { dirs: "", setting: /^\*?$/ };
  if (id.endsWith("_slab")) return { dirs: "ud", optional: true, setting: /^d?$/ };
  if (id.endsWith("_trapdoor")) return { dirs: ALL, optional: true, setting: /^[ud]?\*?$/ };
  if (id.endsWith("_button")) return { dirs: ALL, setting: /^\*?$/ };
  return undefined;
}
