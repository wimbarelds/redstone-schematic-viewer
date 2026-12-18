import { CARTS, RAILS } from "./carts";
import { FRAMES, type Frame } from "./frames";
import type { Inventory } from "./items";

export type View = "side" | "top";
export type Dir = "n" | "e" | "s" | "w" | "u" | "d";

export interface Cell {
  id: string;
  dir: Dir | "";
  setting: string;
  notes: number[];
  token: string;
  /** A minecart sharing the cell, standing on the rail that the rest of the cell describes. */
  cart?: { id: string; dir: Dir | "" };
  /** An item frame sharing the cell, hanging on a neighbouring block. */
  frame?: Frame;
}

export interface Note {
  text: string;
  inventory?: Inventory;
}

export interface Schematic {
  view: View;
  /** Block laid under a whole top-view schematic. */
  ground: string;
  legend: Map<string, string>;
  rows: Array<Array<Cell | null>>;
  notes: Map<number, Note>;
  errors: string[];
  warnings: string[];
}

interface Kind {
  dirs: string;
  setting?: RegExp;
  optional?: boolean;
}

const HORIZONTAL = "nesw";
const ALL = "neswud";

export const KINDS: Record<string, Kind> = {
  hopper: { dirs: "neswd" },
  comparator: { dirs: HORIZONTAL, setting: /^[=-]?$/ },
  repeater: { dirs: HORIZONTAL, setting: /^[1-4]?$/ },
  // Dust takes no direction, only a power level: "*7", or "*" for 15.
  // A frame is written "If:e" for facing east, with its item after an equals sign, as in "If:e=diamond".
  item_frame: { dirs: ALL, optional: true, setting: /^=[a-z0-9_]+$/ },
  glow_item_frame: { dirs: ALL, optional: true, setting: /^=[a-z0-9_]+$/ },
  redstone_wire: { dirs: "", setting: /^\*(1[0-5]|\d)?$/ },
  // A torch is drawn lit, with or without the "*".
  redstone_torch: { dirs: "neswu", setting: /^\*?$/ },
  lever: { dirs: ALL, setting: /^\*?$/ },
  stone_button: { dirs: ALL },
  observer: { dirs: ALL },
  piston: { dirs: ALL },
  sticky_piston: { dirs: ALL },
  dropper: { dirs: ALL },
  dispenser: { dirs: ALL },
  // The second letter points at the other half of a double chest: "se" faces south, joined east.
  chest: { dirs: HORIZONTAL, optional: true, setting: /^[nesw]?$/ },
  crafter: { dirs: ALL, optional: true },
  // u puts a slab in the top half of its cell.
  quartz_slab: { dirs: "ud", optional: true },
  amethyst_cluster: { dirs: ALL },
  // Rails: e or n for the axis, "ne" style for a curve, "^" to climb towards dir, "*" for powered.
  rail: { dirs: HORIZONTAL, optional: true, setting: /^[ew^]?$/ },
  powered_rail: { dirs: HORIZONTAL, optional: true, setting: /^\^?\*?$/ },
  detector_rail: { dirs: HORIZONTAL, optional: true, setting: /^\^?\*?$/ },
  activator_rail: { dirs: HORIZONTAL, optional: true, setting: /^\^?\*?$/ },
  ...Object.fromEntries([...CARTS].map((id) => [id, { dirs: HORIZONTAL, optional: true }])),
};

const ALIASES: Record<string, string> = {
  redstone_dust: "redstone_wire",
  redstone_comparator: "comparator",
  redstone_repeater: "repeater",
  wall_torch: "redstone_torch",
};

/** A note's text, optionally led by {inventory: [...]}. Returns a message if it cannot be read. */
function readNote(source: string, isItem: (id: string) => boolean): Note | string {
  if (!source.startsWith("{")) return { text: source };
  const m = source.match(/^\{\s*inventory\s*:\s*\[([^\]]*)\]\s*\}\s*(.*)$/);
  if (!m) return "an inventory looks like {inventory: ['redstone:64', '']}.";
  const entries = m[1].split(",").map((entry) => entry.trim());
  if (entries.length > 1 && entries.at(-1) === "") entries.pop();
  const inventory: Inventory = [];
  for (const entry of entries) {
    if (entry === "null") {
      inventory.push("disabled");
      continue;
    }
    const slot = entry.match(/^(['"])(.*)\1$/);
    if (!slot) return `slot ${entry || "(blank)"} must be quoted.`;
    if (!slot[2]) {
      inventory.push(null);
      continue;
    }
    const stack = slot[2].match(/^(?:minecraft:)?([a-z0-9_]+)(?::(\d+))?$/);
    if (!stack) return `"${slot[2]}" is not written as item_id:quantity.`;
    const [, id, count = "1"] = stack;
    if (!isItem(id)) return `"${id}" is not a Minecraft item id.`;
    if (+count < 1 || +count > 99) return `"${slot[2]}" needs a quantity from 1 to 99.`;
    inventory.push({ id, count: +count });
  }
  return { text: m[2], inventory };
}

export function parse(
  source: string,
  isBlock: (id: string) => boolean,
  isItem: (id: string) => boolean,
): Schematic {
  const out: Schematic = {
    view: "side",
    ground: "",
    legend: new Map(),
    rows: [],
    notes: new Map(),
    errors: [],
    warnings: [],
  };
  let section = "";
  const gridLines: Array<[number, string[]]> = [];

  source.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    const no = i + 1;
    if (!line || line.startsWith("#")) return;
    let m: RegExpMatchArray | null;
    // Catalogue details, read by catalog.ts for the schematic picker.
    if (/^(category|complexity)\s*:/i.test(line)) return;
    if ((m = line.match(/^view\s*:\s*(\S+)$/i))) {
      if (m[1] === "side" || m[1] === "top") out.view = m[1];
      else out.errors.push(`Line ${no}: view must be "side" or "top".`);
    } else if ((m = line.match(/^ground\s*:\s*(?:minecraft:)?([a-z0-9_]+)$/i))) {
      if (isBlock(m[1])) out.ground = m[1];
      else out.errors.push(`Line ${no}: "${m[1]}" is not a Minecraft block id.`);
    } else if ((m = line.match(/^(legend|grid|notes)\s*:$/i))) {
      section = m[1].toLowerCase();
    } else if (section === "legend") {
      m = line.match(/^([^\s:=+]+)\s*=\s*(?:minecraft:)?([a-z0-9_]+)$/);
      if (!m) return void out.errors.push(`Line ${no}: legend entries look like "H = hopper".`);
      const [, symbol, name] = m;
      const id = ALIASES[name] ?? name;
      if (symbol === ".") out.errors.push(`Line ${no}: "." is reserved for air.`);
      else if (/^\d+$/.test(symbol))
        out.errors.push(`Line ${no}: a symbol cannot be only digits, those are note numbers.`);
      else if (out.legend.has(symbol))
        out.errors.push(`Line ${no}: symbol "${symbol}" is defined twice.`);
      else if (!isBlock(id)) out.errors.push(`Line ${no}: "${id}" is not a Minecraft block id.`);
      else out.legend.set(symbol, id);
    } else if (section === "notes") {
      m = line.match(/^(\d+)\s*[=:]\s*(.+)$/);
      if (!m) return void out.errors.push(`Line ${no}: notes look like "1 = description".`);
      const number = +m[1];
      if (out.notes.has(number))
        return void out.errors.push(`Line ${no}: note ${number} is defined twice.`);
      const note = readNote(m[2], isItem);
      if (typeof note === "string") out.errors.push(`Line ${no}: ${note}`);
      else out.notes.set(number, note);
    } else if (section === "grid") {
      gridLines.push([no, line.split(/\s+/)]);
    } else {
      out.errors.push(`Line ${no}: expected "view:", "ground:", "legend:", "grid:" or "notes:".`);
    }
  });

  // Cells are read after all sections, so legend and notes may come in any order.
  for (const [no, tokens] of gridLines) {
    // A bare number is not a cell: it attaches a note to the cell before it.
    const cells: Array<{ token: string; notes: number[] }> = [];
    for (const token of tokens) {
      if (!/^\d+$/.test(token)) cells.push({ token, notes: [] });
      else if (!cells.length || cells[cells.length - 1].token === ".")
        out.errors.push(`Line ${no}: note ${token} must follow a block.`);
      else {
        cells[cells.length - 1].notes.push(+token);
        if (!out.notes.has(+token))
          out.warnings.push(`Line ${no}: note ${token} has no entry under notes:.`);
      }
    }
    out.rows.push(
      cells.map(({ token, notes }, col): Cell | null => {
        if (token === ".") return null;
        const fail = (message: string) => {
          out.errors.push(`Line ${no}, cell ${col + 1} "${token}": ${message}`);
          return null;
        };
        const [base, rider, ...rest] = token.split("+");
        if (rest.length)
          return fail("a cell holds at most one rider, a minecart on a rail or an item frame.");
        const m = base.match(/^([^:]+)(?::(.*))?$/);
        if (!m) return fail("cannot be read.");
        const [, symbol, state = ""] = m;
        const id = out.legend.get(symbol);
        if (!id) return fail(`"${symbol}" is not in the legend.`);
        const kind = KINDS[id];
        // Dust has a level and a frame an item where other blocks have a direction.
        const bare =
          (id === "redstone_wire" && state.startsWith("*")) ||
          (FRAMES.has(id) && state.startsWith("="));
        const dir = bare ? "" : state.charAt(0);
        const setting = bare ? state : state.slice(1);
        if (dir && !ALL.includes(dir)) return fail("direction must be one of n e s w u d.");
        if (kind) {
          if (!dir && kind.dirs && !kind.optional)
            return fail(`${id} needs a direction (${kind.dirs.split("").join(" ")}).`);
          if (dir && !kind.dirs.includes(dir))
            return fail(
              kind.dirs
                ? `${id} can only face ${kind.dirs.split("").join(" ")}.`
                : `${id} takes no direction.`,
            );
          if (setting && !kind.setting?.test(setting))
            return fail(`"${setting}" is not a valid setting for ${id}.`);
        } else if (setting) return fail(`${id} takes no setting.`);
        if (id === "rail" && /[ew]/.test(setting) && !"ns".includes(dir))
          return fail('a curved rail is written north or south first, such as "ne" or "sw".');
        const across = (d: string) => ("ns".includes(d) ? "ew" : "ns");
        if (id === "chest" && setting && !across(dir).includes(setting))
          return fail("a chest joins to one of its sides, not its front or back.");
        if (FRAMES.has(id) && setting && !isItem(setting.slice(1)))
          return fail(`"${setting.slice(1)}" is not a Minecraft item id.`);
        const cell: Cell = { id, dir: dir as Dir | "", setting, notes, token };
        if (rider !== undefined) {
          const [cartSymbol, cartState = "", ...more] = rider.split(":");
          const cartId = out.legend.get(cartSymbol);
          if (cartId && FRAMES.has(cartId)) {
            // "Cm:w+If:e=diamond": a frame hanging beside a block that fills the cell.
            const written = cartState.match(/^([neswud])?(?:=([a-z0-9_]+))?$/);
            if (more.length || !written)
              return fail("a frame is written like If:e or If:e=diamond.");
            const [, frameDir = "s", item = ""] = written;
            if (item && !isItem(item)) return fail(`"${item}" is not a Minecraft item id.`);
            cell.frame = { id: cartId, dir: frameDir, item };
            return cell;
          }
          const cartDir = cartState;
          if (!RAILS.has(id)) return fail("only a rail can have a minecart on it.");
          if (!cartId || !CARTS.has(cartId)) return fail(`"${cartSymbol}" is not a minecart.`);
          if (more.length || cartDir.length > 1 || (cartDir && !HORIZONTAL.includes(cartDir)))
            return fail("a minecart can only face n e s w.");
          cell.cart = { id: cartId, dir: cartDir as Dir | "" };
        }
        return cell;
      }),
    );
  }
  if (out.ground && out.view === "side")
    out.warnings.push(
      "ground: only applies to top views; in a side view, draw the floor in the grid.",
    );
  if (!out.rows.length) out.errors.push("No grid: section with cells found.");
  return out;
}
