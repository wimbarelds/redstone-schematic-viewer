// Bidirectional shorthand + raw `[k=v]` blockstate property model for slice cell autocomplete.
import { CARTS } from "../minecraft/models/carts";
import { FRAMES } from "../minecraft/models/frames";
import { MOBS } from "../minecraft/models/mobs";
import { crafterLetters, crafterOrientation, isBareState, kindOf, LIQUIDS } from "./cell";
import type { BlockstateSchema } from "../minecraft/resources";

export interface PropOption {
  value: string;
  label: string;
  title?: string;
}

export interface PropertySpec {
  name: string;
  values: PropOption[];
  defaultValue: string;
  /** True when this property serializes into compact `:dir`/setting shorthand instead of `[k=v]`. */
  shorthand: boolean;
  /** True when the value set is a compact numeric sequence like 0..15 or 0..24. */
  numericGrid?: boolean;
}

export interface BlockPropertyGroups {
  primary: PropertySpec[];
  more: PropertySpec[];
}

export interface ParsedCellToken {
  symbol: string;
  dir: string;
  setting: string;
  rawProps: Record<string, string>;
  rider: string;
}

const DIR_FULL: Record<string, string> = {
  n: "north",
  e: "east",
  s: "south",
  w: "west",
  u: "up",
  d: "down",
};

const DIR_SHORT: Record<string, string> = {
  north: "n",
  east: "e",
  south: "s",
  west: "w",
  up: "u",
  down: "d",
};

const CORE_PRIORITY: Record<string, number> = {
  facing: 10,
  axis: 11,
  orientation: 12,
  face: 13,
  half: 14,
  type: 15,
  shape: 16,
  delay: 17,
  mode: 18,
  open: 19,
  lit: 20,
  powered: 21,
  power: 22,
  triggered: 23,
  extended: 24,
  level: 25,
  inverted: 26,
  sculk_sensor_phase: 27,
  locked: 28,
  enabled: 29,
  vertical_direction: 10,
  crafting: 30,
  has_book: 31,
  note: 32,
  instrument: 33,
  up: 34,
};

const SECONDARY_NAMES = new Set([
  "waterlogged",
  "north",
  "east",
  "south",
  "west",
  "down",
  "in_wall",
  "hinge",
  "part",
  "occupied",
  "persistent",
  "distance",
  "snowy",
  "attached",
  "disarmed",
  "conditional",
]);

function isSecondaryProp(name: string): boolean {
  return SECONDARY_NAMES.has(name) || /^slot_\d+_occupied$/.test(name);
}

/** A cell without what shares it, and what that is: a "+" in a formula is not where that starts. */
export function splitRider(token: string): [base: string, rider?: string] {
  let depth = 0;
  for (let i = 0; i < token.length; i++) {
    const letter = token[i];
    if (letter === "{") depth++;
    else if (letter === "}") depth--;
    else if (letter === "+" && depth <= 0) return [token.slice(0, i), token.slice(i + 1)];
  }
  return [token];
}

/** What is in an item frame, as it is written: If:e=diamond. */
export const heldItem = (token: string) => token.match(/^[^:[]+:[neswud]?=(.*)$/)?.[1] ?? "";

/** The same frame with something else in it, or with nothing. */
export function withHeldItem(token: string, item: string): string {
  const [, symbol = token, dir = ""] = token.match(/^([^:[]+)(?::([neswud]?))?/) ?? [];
  const state = dir + (item && `=${item}`);
  return state ? `${symbol}:${state}` : symbol;
}

/** Splits `Sym:dirSetting[k=v,k2=v2]+Rider` safely even when half-typed. */
export function parseRawCellToken(blockId: string, rawToken: string): ParsedCellToken {
  const [head, shares] = splitRider(rawToken);
  const rider = shares === undefined ? "" : `+${shares}`;

  const brOpen = head.indexOf("[");
  const basePart = brOpen === -1 ? head : head.slice(0, brOpen);
  const rawProps: Record<string, string> = {};
  if (brOpen !== -1) {
    const brClose = head.lastIndexOf("]");
    const body = head.slice(brOpen + 1, brClose > brOpen ? brClose : head.length);
    for (const part of body.split(",")) {
      const eq = part.indexOf("=");
      if (eq > 0) {
        const k = part.slice(0, eq).trim().toLowerCase();
        const written = part.slice(eq + 1).trim();
        // The name of a param, as in facing={output}, can have capitals.
        const v = written.includes("{") ? written : written.toLowerCase();
        if (k && v) rawProps[k] = v;
      }
    }
  }

  const colon = basePart.indexOf(":");
  const symbol = colon === -1 ? basePart : basePart.slice(0, colon);
  let state = colon === -1 ? "" : basePart.slice(colon + 1);
  if (state.endsWith("~")) {
    state = state.slice(0, -1);
    rawProps.waterlogged = "true";
  }

  const bare = isBareState(blockId, state);
  const dir = bare ? "" : state.charAt(0);
  const setting = bare ? state : state.slice(1);

  return { symbol, dir, setting, rawProps, rider };
}

const isLight = (blockId: string) => blockId === "redstone_lamp" || blockId.endsWith("copper_bulb");

/** Which shorthand properties this block supports directly via `:dir`/setting notation. */
function shorthandPropNames(blockId: string): Set<string> {
  const set = new Set<string>();
  const kind = kindOf(blockId);
  if (!kind) return set;

  if (blockId === "pointed_dripstone") return set.add("vertical_direction");
  if (blockId === "bubble_column") return set.add("drag");
  if (LIQUIDS.has(blockId)) {
    set.add("level");
    return set;
  }
  if (isLight(blockId)) {
    set.add("lit");
    return set;
  }
  if (blockId === "note_block") {
    set.add("powered");
    return set;
  }
  if (blockId === "redstone_wire") {
    set.add("power");
    return set;
  }
  if (blockId.endsWith("_slab")) {
    set.add("type");
    return set;
  }
  if (blockId === "rail") {
    set.add("shape");
    return set;
  }
  if (blockId === "powered_rail" || blockId === "detector_rail" || blockId === "activator_rail") {
    set.add("shape");
    set.add("powered");
    return set;
  }

  if (blockId === "crafter") return set.add("orientation").add("triggered");
  if (kind.dirs) set.add("facing");
  if (blockId === "repeater") set.add("delay").add("locked").add("powered");
  else if (blockId === "comparator") set.add("mode").add("powered");
  else if (blockId === "redstone_torch") set.add("lit");
  else if (blockId === "hopper") set.add("enabled");
  else if (blockId === "piston" || blockId === "sticky_piston") set.add("extended");
  else if (blockId === "dropper" || blockId === "dispenser") {
    set.add("triggered");
  } else if (blockId === "lever" || blockId.endsWith("_button")) {
    set.add("powered");
  } else if (blockId.endsWith("_trapdoor")) {
    set.add("half");
    set.add("open");
  } else if (blockId.endsWith("_stairs")) {
    set.add("half");
  } else if (blockId === "piston_head") {
    set.add("type");
  }
  return set;
}

const RAIL_SHAPES_STRAIGHT = [
  { value: "east_west", label: "e-w", title: "east_west (:e)" },
  { value: "north_south", label: "n-s", title: "north_south (:n)" },
  { value: "ascending_east", label: "e^", title: "ascending_east (:e^)" },
  { value: "ascending_west", label: "w^", title: "ascending_west (:w^)" },
  { value: "ascending_north", label: "n^", title: "ascending_north (:n^)" },
  { value: "ascending_south", label: "s^", title: "ascending_south (:s^)" },
];

const RAIL_SHAPES_ALL = [
  ...RAIL_SHAPES_STRAIGHT,
  { value: "north_east", label: "ne", title: "north_east (:ne)" },
  { value: "north_west", label: "nw", title: "north_west (:nw)" },
  { value: "south_east", label: "se", title: "south_east (:se)" },
  { value: "south_west", label: "sw", title: "south_west (:sw)" },
];

function makeOptionList(
  blockId: string,
  propName: string,
  values: string[],
  isShorthand: boolean,
): PropOption[] {
  if (isShorthand && propName === "facing") {
    const dirs =
      blockId === "redstone_torch"
        ? ["u", "n", "e", "s", "w"]
        : blockId.endsWith("_trapdoor")
          ? ["n", "e", "s", "w"]
          : (kindOf(blockId)?.dirs ?? "nesw").split("");
    return dirs.map((d) => ({
      value: DIR_FULL[d] ?? d,
      label: d,
      title: DIR_FULL[d] ?? d,
    }));
  }
  if (isShorthand && propName === "vertical_direction")
    return values.map((value) => ({ value, label: DIR_SHORT[value] ?? value, title: value }));
  if (isShorthand && propName === "orientation") {
    return values.map((value) => {
      const letters = crafterLetters(value);
      return { value, label: letters, title: `${value} (:${letters})` };
    });
  }
  if (isShorthand && propName === "shape" && blockId === "rail") {
    return RAIL_SHAPES_ALL;
  }
  if (
    isShorthand &&
    propName === "shape" &&
    (blockId === "powered_rail" || blockId === "detector_rail" || blockId === "activator_rail")
  ) {
    return RAIL_SHAPES_STRAIGHT;
  }
  return values.map((v) => ({ value: v, label: v }));
}

/**
 * Returns grouped blockstate properties for `blockId`, with shorthand-supported and core
 * properties first. Only collapses secondary properties into `more` when a block has > 5 props
 * and at least 2 secondary props (so everyday redstone blocks show everything upfront).
 */
export function getBlockPropertyGroups(
  blockId: string,
  schema: BlockstateSchema,
): BlockPropertyGroups {
  const shortSet = shorthandPropNames(blockId);
  const specs: PropertySpec[] = [];
  const seen = new Set<string>();

  // Entities (`item_frame`, `glow_item_frame`, minecarts, mobs) only use shorthand facing (no `[k=v]` props).
  if (FRAMES.has(blockId) || CARTS.has(blockId) || MOBS.has(blockId)) {
    const values = makeOptionList(blockId, "facing", [], true);
    return {
      primary: [
        {
          name: "facing",
          values,
          defaultValue: CARTS.has(blockId) ? "east" : "south",
          shorthand: true,
        },
      ],
      more: [],
    };
  }

  // Ensure shorthand facing appears even when Minecraft splits standing/wall IDs (redstone_torch).
  if (shortSet.has("facing") && !schema.properties.has("facing")) {
    const values = makeOptionList(blockId, "facing", [], true);
    specs.push({
      name: "facing",
      values,
      defaultValue:
        blockId === "redstone_torch"
          ? "up"
          : FRAMES.has(blockId)
            ? "south"
            : (values[0]?.value ?? "north"),
      shorthand: true,
    });
    seen.add("facing");
  }

  for (const [name, rawVals] of schema.properties) {
    if (seen.has(name)) continue;
    const isShort = shortSet.has(name) || name === "waterlogged";
    const values = makeOptionList(blockId, name, rawVals, isShort);
    const numericGrid = rawVals.length >= 8 && rawVals.every((v) => /^\d+$/.test(v));
    specs.push({
      name,
      values,
      defaultValue: schema.defaults[name] ?? values[0]?.value ?? "",
      shorthand: isShort,
      numericGrid,
    });
  }

  // Few blocks are ever in water, so that comes after the rest.
  const leads = (spec: PropertySpec) => spec.shorthand && spec.name !== "waterlogged";
  specs.sort((a, b) => {
    if (leads(a) !== leads(b)) return leads(a) ? -1 : 1;
    const pa = CORE_PRIORITY[a.name] ?? (isSecondaryProp(a.name) ? 100 : 50);
    const pb = CORE_PRIORITY[b.name] ?? (isSecondaryProp(b.name) ? 100 : 50);
    if (pa !== pb) return pa - pb;
    return a.name.localeCompare(b.name);
  });

  if (specs.length <= 5) {
    return { primary: specs, more: [] };
  }

  const primary: PropertySpec[] = [];
  const more: PropertySpec[] = [];
  for (const s of specs) {
    if (!leads(s) && isSecondaryProp(s.name)) more.push(s);
    else primary.push(s);
  }
  if (more.length < 2 || primary.length === 0) {
    return { primary: specs, more: [] };
  }
  return { primary, more };
}

/** Decodes effective property values for a cell token (defaults + shorthand + `[k=v]`). */
export function readCellProperties(
  blockId: string,
  rawToken: string,
  schema: BlockstateSchema,
): Record<string, string> {
  const parsed = parseRawCellToken(blockId, rawToken);
  const out: Record<string, string> = { ...schema.defaults };

  if (blockId === "redstone_torch") {
    out.facing = parsed.dir ? (DIR_FULL[parsed.dir] ?? "up") : "up";
    out.lit = parsed.setting === "-" ? "false" : "true";
  } else if (FRAMES.has(blockId) || MOBS.has(blockId)) {
    out.facing = parsed.dir ? (DIR_FULL[parsed.dir] ?? "south") : "south";
  } else if (CARTS.has(blockId)) {
    out.facing = parsed.dir ? (DIR_FULL[parsed.dir] ?? "east") : "east";
  } else if (LIQUIDS.has(blockId)) {
    out.level = parsed.setting || "0";
  } else if (blockId === "crafter") {
    out.orientation = crafterOrientation(parsed.dir, parsed.setting);
    out.triggered = String(parsed.setting.endsWith("*"));
  } else if (blockId === "pointed_dripstone") {
    if (parsed.dir) out.vertical_direction = DIR_FULL[parsed.dir] ?? "up";
  } else if (blockId === "bubble_column") {
    if (parsed.dir) out.drag = String(parsed.dir === "d");
  } else if (isLight(blockId)) {
    out.lit = parsed.setting === "*" ? "true" : "false";
  } else if (blockId === "note_block") {
    out.powered = parsed.setting === "*" ? "true" : "false";
  } else if (blockId === "redstone_wire") {
    if (parsed.setting.startsWith("*")) {
      const n = parsed.setting.slice(1);
      out.power = n ? n : "15";
    } else {
      out.power = "0";
    }
  } else if (blockId.endsWith("_slab")) {
    if (parsed.dir === "u" && parsed.setting === "d") out.type = "double";
    else if (parsed.dir === "u") out.type = "top";
    else out.type = "bottom";
  } else if (blockId.endsWith("_trapdoor")) {
    if (parsed.dir === "u") {
      out.half = "top";
    } else if (parsed.dir === "d") {
      out.half = "bottom";
    } else if (parsed.dir && DIR_FULL[parsed.dir]) {
      out.facing = DIR_FULL[parsed.dir]!;
    }
    if (parsed.setting.includes("u")) out.half = "top";
    else if (parsed.setting.includes("d")) out.half = "bottom";
    out.open = parsed.setting.includes("*") ? "true" : "false";
  } else if (
    blockId === "rail" ||
    blockId === "powered_rail" ||
    blockId === "detector_rail" ||
    blockId === "activator_rail"
  ) {
    const cleanSet = parsed.setting.replace("*", "");
    if (cleanSet === "^") {
      out.shape = `ascending_${DIR_FULL[parsed.dir || "e"] ?? "east"}`;
    } else if (
      (parsed.dir === "n" || parsed.dir === "s") &&
      (cleanSet === "e" || cleanSet === "w")
    ) {
      out.shape = `${DIR_FULL[parsed.dir]}_${DIR_FULL[cleanSet]}`;
    } else if (parsed.dir === "n" || parsed.dir === "s") {
      out.shape = "north_south";
    } else {
      out.shape = "east_west";
    }
    if (blockId !== "rail") {
      out.powered = parsed.setting.includes("*") ? "true" : "false";
    }
  } else {
    if (parsed.dir && DIR_FULL[parsed.dir]) {
      out.facing = DIR_FULL[parsed.dir]!;
    }
    if (blockId === "repeater") {
      out.delay = parsed.setting.match(/^[1-4]/)?.[0] ?? "1";
      out.locked = String(parsed.setting.includes("="));
      out.powered = String(parsed.setting.includes("*"));
    } else if (blockId === "comparator") {
      out.mode = parsed.setting.includes("-") ? "subtract" : "compare";
      out.powered = parsed.setting.includes("*") ? "true" : "false";
    } else if (blockId === "hopper") {
      out.enabled = String(parsed.setting !== "-");
    } else if (blockId === "piston" || blockId === "sticky_piston") {
      out.extended = parsed.setting === "*" ? "true" : "false";
    } else if (blockId === "dropper" || blockId === "dispenser") {
      out.triggered = parsed.setting === "*" ? "true" : "false";
    } else if (blockId === "lever" || blockId.endsWith("_button")) {
      out.powered = parsed.setting === "*" ? "true" : "false";
    } else if (blockId.endsWith("_stairs")) {
      out.half = parsed.setting === "u" ? "top" : "bottom";
    } else if (blockId === "piston_head") {
      out.type = parsed.setting === "s" ? "sticky" : "normal";
    }
  }

  for (const [k, v] of Object.entries(parsed.rawProps)) {
    out[k] = v;
  }
  return out;
}

/**
 * Updates one property on a cell token and serializes back to the cleanest canonical form:
 * shorthand `:dir`/setting whenever supported, `[k=v]` otherwise (omitting default values).
 */
export function applyCellProperty(
  blockId: string,
  rawToken: string,
  schema: BlockstateSchema,
  propName: string,
  nextValue: string,
): string {
  const parsed = parseRawCellToken(blockId, rawToken);
  const symbol = parsed.symbol;
  const shortSet = shorthandPropNames(blockId);
  const current = readCellProperties(blockId, rawToken, schema);
  const rawProps: Record<string, string> = { ...parsed.rawProps };

  let dir = parsed.dir;
  let setting = parsed.setting;

  if (shortSet.has(propName)) {
    // Clear any redundant raw `[propName=...]` override when setting via shorthand.
    delete rawProps[propName];
    current[propName] = nextValue;

    if (LIQUIDS.has(blockId)) {
      dir = "";
      setting = nextValue === "0" ? "" : nextValue;
    } else if (blockId === "crafter") {
      delete rawProps.orientation;
      delete rawProps.triggered;
      const letters = crafterLetters(current.orientation ?? "south_up");
      dir = letters.charAt(0);
      setting = letters.slice(1) + (current.triggered === "true" ? "*" : "");
    } else if (blockId === "pointed_dripstone") {
      dir = nextValue === "down" ? "d" : "";
    } else if (blockId === "bubble_column") {
      dir = nextValue === "true" ? "d" : "u";
    } else if (isLight(blockId)) {
      dir = "";
      setting = nextValue === "true" ? "*" : "";
    } else if (blockId === "note_block") {
      dir = "";
      setting = nextValue === "true" ? "*" : "";
    } else if (blockId === "redstone_wire") {
      dir = "";
      setting = nextValue === "0" ? "" : nextValue === "15" ? "*" : `*${nextValue}`;
    } else if (blockId.endsWith("_slab")) {
      dir = nextValue === "top" ? "u" : nextValue === "double" ? "u" : "d";
      setting = nextValue === "double" ? "d" : "";
    } else if (blockId.endsWith("_trapdoor")) {
      const f = DIR_SHORT[current.facing ?? ""] ?? (dir && "nesw".includes(dir) ? dir : "");
      const half = current.half === "top" ? "u" : "";
      const open = current.open === "true" ? "*" : "";
      if (f) {
        dir = f;
        setting = `${half}${open}`;
      } else {
        dir = half;
        setting = open;
      }
    } else if (
      blockId === "rail" ||
      blockId === "powered_rail" ||
      blockId === "detector_rail" ||
      blockId === "activator_rail"
    ) {
      const shape = current.shape ?? "east_west";
      const pow = blockId !== "rail" && current.powered === "true" ? "*" : "";
      if (shape.startsWith("ascending_")) {
        const d = DIR_SHORT[shape.slice("ascending_".length)] ?? "e";
        dir = d;
        setting = `^${pow}`;
      } else if (shape === "north_south") {
        dir = "n";
        setting = pow;
      } else if (shape === "east_west") {
        dir = "e";
        setting = pow;
      } else {
        const [a, b] = shape.split("_");
        dir = DIR_SHORT[a ?? ""] ?? "n";
        setting = `${DIR_SHORT[b ?? ""] ?? "e"}${pow}`;
      }
    } else if (blockId === "redstone_torch") {
      const f = DIR_SHORT[current.facing ?? "up"] ?? "u";
      dir = f;
      setting = current.lit === "false" ? "-" : "";
    } else if (FRAMES.has(blockId)) {
      dir = DIR_SHORT[nextValue] ?? nextValue;
      // Preserve any `=item` suffix on the item frame.
      setting = parsed.setting.startsWith("=") ? parsed.setting : "";
    } else if (CARTS.has(blockId) || MOBS.has(blockId)) {
      dir = DIR_SHORT[nextValue] ?? nextValue;
      setting = "";
    } else {
      const kind = kindOf(blockId);
      if (propName === "facing") {
        dir = DIR_SHORT[nextValue] ?? nextValue;
      } else if (
        !dir &&
        kind?.dirs &&
        !kind.optional &&
        !(blockId === "hopper" && rawProps.facing)
      ) {
        dir = DIR_SHORT[current.facing ?? ""] ?? kind.dirs[0] ?? "e";
      }

      if (blockId === "repeater") {
        const delay = current.delay && current.delay !== "1" ? current.delay : "";
        const locked = current.locked === "true" ? "=" : "";
        setting = delay + locked + (current.powered === "true" ? "*" : "");
      } else if (blockId === "comparator") {
        const subtract = current.mode === "subtract" ? "-" : "";
        setting = subtract + (current.powered === "true" ? "*" : "");
      } else if (blockId === "hopper") {
        setting = current.enabled === "false" ? "-" : "";
      } else if (blockId === "piston" || blockId === "sticky_piston") {
        setting = current.extended === "true" ? "*" : "";
      } else if (blockId === "dropper" || blockId === "dispenser") {
        setting = current.triggered === "true" ? "*" : "";
      } else if (blockId === "lever" || blockId.endsWith("_button")) {
        setting = current.powered === "true" ? "*" : "";
      } else if (blockId.endsWith("_stairs")) {
        setting = current.half === "top" ? "u" : "";
        if (setting) dir ||= DIR_SHORT[current.facing ?? ""] ?? "n";
      } else if (blockId === "piston_head") {
        setting = current.type === "sticky" ? "s" : "";
      }
    }
  } else {
    const def = schema.defaults[propName];
    if (nextValue === def) {
      delete rawProps[propName];
    } else {
      rawProps[propName] = nextValue;
    }
  }

  const inWater = rawProps.waterlogged === "true" ? "~" : "";
  if (inWater) delete rawProps.waterlogged;
  const statePart = dir || setting || inWater ? `:${dir}${setting}${inWater}` : "";
  const propEntries = Object.entries(rawProps).sort((a, b) => a[0].localeCompare(b[0]));
  const propsPart = propEntries.length
    ? `[${propEntries.map(([k, v]) => `${k}=${v}`).join(",")}]`
    : "";
  return `${symbol}${statePart}${propsPart}${parsed.rider}`;
}
