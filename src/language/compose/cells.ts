import { CARTS, RAILS } from "../../minecraft/models/carts";
import { FRAMES } from "../../minecraft/models/frames";
import { BOATS } from "../../minecraft/models/boats";
import { boatOf, fitsInBoat, MOBS } from "../../minecraft/models/mobs";
import type { Inventory } from "../../minecraft/items";
import { readId, readItem, readTitle, splitQuantity, writeItem } from "../../minecraft/titles";
import { isBareState, isChest, kindOf, LIQUIDS, type Cell, type Dir, type Note } from "../cell";
import type { Diagnostic, ExprNode, Span } from "../ast";
import {
  EvalError,
  describeValue,
  evalExpr,
  isSlotValue,
  MAX_SLOTS,
  parseExpr,
  type EvalEnv,
  type Value,
} from "../expr";
import { BLOCK_ALIASES } from "../parser";
import { ALL_DIRS, HORIZONTAL } from "./types";

export function interpolateToken(
  raw: string,
  env: EvalEnv,
  span: Span,
  errors: Diagnostic[],
): string {
  if (!raw.includes("{")) return raw;
  return raw.replace(/\{([^}]+)\}/g, (_match, exprText: string) => {
    const parsed = parseExpr(exprText);
    if (parsed.error || !parsed.node) {
      errors.push({
        message: `Invalid template "{${exprText}}": ${parsed.error?.message ?? "syntax error"}`,
        span,
      });
      return "";
    }
    try {
      const val = evalExpr(parsed.node, env);
      if (typeof val === "string" || typeof val === "number" || typeof val === "boolean") {
        return String(val);
      }
      errors.push({
        message: `Template "{${exprText}}" must evaluate to a number, string, or boolean.`,
        span,
      });
      return "";
    } catch (e) {
      if (e instanceof EvalError) errors.push({ message: e.message, span });
      return "";
    }
  });
}

function extractRawProps(
  input: string,
  span: Span,
  errors: Diagnostic[],
): { clean: string; rawProps?: Record<string, string> } {
  const open = input.indexOf("[");
  if (open === -1) return { clean: input };
  const close = input.lastIndexOf("]");
  if (close === -1 || close < open) {
    errors.push({ message: `Line ${span.line} "${input}": unclosed "[" in blockstate.`, span });
    return { clean: input.slice(0, open) };
  }
  const trailing = input.slice(close + 1).trim();
  if (trailing) {
    errors.push({
      message: `Line ${span.line} "${input}": unexpected "${trailing}" after "]".`,
      span,
    });
  }
  const body = input.slice(open + 1, close).trim();
  const rawProps: Record<string, string> = {};
  if (body) {
    for (const part of body.split(",")) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const eq = trimmed.indexOf("=");
      if (eq <= 0 || eq === trimmed.length - 1) {
        errors.push({
          message: `Line ${span.line} "${input}": blockstate property "${trimmed}" must look like key=value.`,
          span,
        });
        continue;
      }
      const k = trimmed.slice(0, eq).trim();
      const v = trimmed.slice(eq + 1).trim();
      if (!/^[a-z0-9_]+$/i.test(k) || !/^[a-z0-9_-]+$/i.test(v)) {
        errors.push({
          message: `Line ${span.line} "${input}": invalid blockstate "${trimmed}".`,
          span,
        });
        continue;
      }
      rawProps[k.toLowerCase()] = v.toLowerCase();
    }
  }
  return {
    clean: input.slice(0, open),
    rawProps: Object.keys(rawProps).length ? rawProps : undefined,
  };
}

export interface CellContext {
  legend: Map<string, string>;
  isBlock: (id: string) => boolean;
  isItem: (id: string) => boolean;
  /** The states of a block, with the values that each can have. */
  statesOf?: (id: string) => Map<string, string[]>;
  /** The names that have a value here, such as those of params. */
  names?: string[];
  allowDirectBlockId?: boolean;
}

/** What is wrong with the states between brackets, if the block cannot have them. */
function wrongState(
  id: string,
  rawProps: Record<string, string>,
  { statesOf, names = [] }: CellContext,
): string | undefined {
  const states = statesOf?.(id);
  if (!states) return undefined;
  for (const [key, value] of Object.entries(rawProps)) {
    if (FRAMES.has(id) && key === "potion_contents") continue;
    const values = states.get(key);
    if (!values) {
      const known = [...states.keys()].join(", ");
      return `${id} has no state "${key}". ${known ? `It has ${known}.` : "It has none."}`;
    }
    if (values.includes(value)) continue;
    const name = names.find((name) => name.toLowerCase() === value);
    if (name) return `put braces around a name to use its value: [${key}={${name}}].`;
    return `${key} of ${id} cannot be "${value}". It can be ${values.join(", ")}.`;
  }
  return undefined;
}

/** Writes the id of what is in a frame, if that is a title: a param can have either. */
function withFrameId(token: string): string {
  const [, before, title] = token.match(/^(.*=)([A-Z][^=[\]]*)$/) ?? [];
  const item = title ? readTitle(title) : "";
  return typeof item === "string" ? token : before + writeItem(item);
}

export function parseCellToken(
  rawToken: string,
  notes: number[],
  span: Span,
  errors: Diagnostic[],
  context: CellContext,
): Cell | null {
  const { legend, isBlock, isItem, statesOf, allowDirectBlockId = false } = context;
  const token = withFrameId(rawToken);
  const fail = (message: string) => {
    errors.push({ message: `Line ${span.line} "${token}": ${message}`, span });
    return null;
  };
  if (token === ".") return allowDirectBlockId ? fail("write air for no block.") : null;
  const [rawBase, rider, ...rest] = token.split("+");
  if (rest.length) {
    return fail("a cell holds at most one rider: a minecart on a rail, an item frame or a mob.");
  }
  const { clean: base, rawProps } = extractRawProps(rawBase, span, errors);
  const cleanBase = base.replace(/^minecraft:/, "");
  const m = cleanBase.match(/^([^:]+)(?::(.*))?$/);
  if (!m) return fail("cannot be read.");
  const [, symbol, written = ""] = m;
  // Last of all, "~" puts the block in water.
  const inWater = written.endsWith("~");
  const state = inWater ? written.slice(0, -1) : written;

  let id = legend.get(symbol);
  const named = BLOCK_ALIASES[symbol] ?? symbol;
  if (!id && allowDirectBlockId && isBlock(named)) {
    id = named;
  }
  if (!id)
    return fail(
      allowDirectBlockId ? `"${symbol}" is not a block.` : `"${symbol}" is not in the legend.`,
    );

  const wrong = rawProps && wrongState(id, rawProps, context);
  if (wrong) return fail(wrong);
  if (inWater && statesOf && !statesOf(id).has("waterlogged"))
    return fail(`${id} cannot be waterlogged.`);
  const kind = kindOf(id);
  const bare = isBareState(id, state);
  const dir = bare ? "" : state.charAt(0);
  const setting = bare ? state : state.slice(1);
  if (dir && LIQUIDS.has(id)) return fail(`${id} takes a level from 0 (source) to 15.`);
  if (dir && !ALL_DIRS.includes(dir)) return fail("direction must be one of n e s w u d.");
  if (kind) {
    // The game's own notation has it among the states: hopper[facing=east].
    if (!dir && kind.dirs && !kind.optional && !rawProps?.facing) {
      return fail(`${id} needs a direction (${kind.dirs.split("").join(" ")}).`);
    }
    if (dir && !kind.dirs.includes(dir)) {
      return fail(
        kind.dirs
          ? `${id} can only face ${kind.dirs.split("").join(" ")}.`
          : `${id} takes no direction.`,
      );
    }
    if (setting && !kind.setting?.test(setting)) {
      if (LIQUIDS.has(id)) return fail(`${id} takes a level from 0 (source) to 15.`);
      return fail(
        kind.help
          ? `"${setting}" is not a setting of ${id}. It takes ${kind.help}.`
          : `${id} takes no setting.`,
      );
    }
  } else if (setting) {
    return fail(`${id} takes no setting.`);
  }
  if (id.endsWith("_slab") && setting && !(dir === "u" && setting === "d")) {
    return fail('a slab takes "u" (top), "d" (bottom), or "ud" (double).');
  }
  if (id.endsWith("_trapdoor") && "ud".includes(dir) && dir && /[ud]/.test(setting)) {
    return fail('a trapdoor takes optional facing (n e s w), half (u/d), and "*" for open.');
  }
  if (id === "rail" && /[ew]/.test(setting) && !"ns".includes(dir)) {
    return fail('a curved rail is written north or south first, such as "ne" or "sw".');
  }
  if (LIQUIDS.has(id) && setting && rawProps?.level) {
    return fail("the level is given twice.");
  }
  const across = (d: string) => ("ns".includes(d) ? "ew" : "ns");
  if (isChest(id) && setting && !across(dir).includes(setting)) {
    return fail("a chest joins to one of its sides, not its front or back.");
  }
  if (
    id === "crafter" &&
    /^[neswu]/.test(setting) &&
    "ud".includes(dir) === setting.startsWith("u")
  ) {
    return fail(
      "ud".includes(dir)
        ? `the top of a crafter that faces ${dir === "u" ? "up" : "down"} is at its n, e, s or w side.`
        : "the top of a crafter that faces sideways is always up.",
    );
  }
  if (FRAMES.has(id) && (setting || rawProps?.potion_contents)) {
    const contents = rawProps?.potion_contents;
    const item = readId(
      setting.slice(1) + (contents ? `[potion_contents=${contents}]` : ""),
      isItem,
    );
    if (typeof item === "string") return fail(item);
  }

  const cell: Cell = {
    id,
    dir: dir as Dir | "",
    setting,
    notes,
    token,
    ...((rawProps || inWater) && {
      rawProps: { ...rawProps, ...(inWater && { waterlogged: "true" }) },
    }),
  };

  if (rider !== undefined) {
    const [cartSymbol, cartState = "", ...more] = rider.split(":");
    const cartId =
      legend.get(cartSymbol) ??
      (allowDirectBlockId && isBlock(cartSymbol) ? cartSymbol : undefined);
    if (cartId && FRAMES.has(cartId)) {
      const written = cartState.match(/^([neswud])?(?:=([a-z0-9_]+(?:\[.*\])?))?$/);
      if (more.length || !written) return fail("a frame is written like If:e or If:e=diamond.");
      const [, frameDir = "s", held] = written;
      const item = held ? readId(held, isItem) : { id: "" };
      if (typeof item === "string") return fail(item);
      cell.frame = {
        id: cartId,
        dir: frameDir,
        item: item.id,
        ...(item.potion && { potion: item.potion }),
      };
      return cell;
    }
    const cartDir = cartState;
    if (cartId && MOBS.has(cartId)) {
      if (more.length || cartDir.length > 1 || (cartDir && !HORIZONTAL.includes(cartDir))) {
        return fail("a mob can only face n e s w.");
      }
      if (BOATS.has(id)) {
        return fail(
          `what is in a boat goes in a note: 1 = { passengers: ["${cartId}"] } for ${symbol} 1.`,
        );
      }
      cell.mob = { id: cartId, dir: cartDir as Dir | "" };
      return cell;
    }
    if (!RAILS.has(id)) return fail("only a rail can have a minecart on it.");
    if (!cartId || !CARTS.has(cartId)) return fail(`"${cartSymbol}" is not a minecart.`);
    if (more.length || cartDir.length > 1 || (cartDir && !HORIZONTAL.includes(cartDir))) {
      return fail("a minecart can only face n e s w.");
    }
    cell.cart = { id: cartId, dir: cartDir as Dir | "" };
  }

  return cell;
}

export const hasBoat = (cell: Cell) => boatOf(cell) !== undefined;

function readPassengers(value: Value, span: Span, errors: Diagnostic[]): string[] | undefined {
  const fail = (message: string) => void errors.push({ message, span });
  if (!Array.isArray(value)) return fail('passengers must be a list of mobs, such as ["zombie"].');
  if (value.length > 2) return fail("a boat has room for 2 passengers.");
  const ids = value.map((entry) =>
    typeof entry === "string" ? entry.replace(/^minecraft:/, "") : describeValue(entry),
  );
  const wrong = ids.find((id) => !fitsInBoat(id));
  if (wrong === undefined) return ids;
  return fail(
    MOBS.has(wrong) && !BOATS.has(wrong)
      ? `"${wrong}" is too wide for a boat.`
      : `"${wrong}" is not a mob that can be drawn.`,
  );
}

/** What a note says between braces: the inventory of a block, or the passengers of a boat. */
export function evalNoteContents(
  expr: ExprNode,
  env: EvalEnv,
  isItem: (id: string) => boolean,
  errors: Diagnostic[],
): Pick<Note, "inventory" | "passengers"> | undefined {
  try {
    const raw = evalExpr(expr, env);
    const isObject = typeof raw === "object" && raw !== null && !Array.isArray(raw);
    if (isObject && "passengers" in raw) {
      const passengers = readPassengers(raw.passengers as Value, expr.span, errors);
      return passengers && { passengers };
    }
    if (!isObject || !("inventory" in raw)) {
      errors.push({
        message: "Note object must look like { inventory: [...] } or { passengers: [...] }.",
        span: expr.span,
      });
      return undefined;
    }
    const slotsRaw = (raw as Record<string, Value>).inventory;
    if (!Array.isArray(slotsRaw)) {
      errors.push({ message: "inventory must be a list of slots.", span: expr.span });
      return undefined;
    }
    const flat: Value[] = [];
    let seen = 0;
    const flatten = (arr: Value[]) => {
      for (const el of arr) {
        // Lists in lists can hold far more than anyone wrote down.
        if (++seen > MAX_SLOTS) throw new EvalError("An inventory has too many slots.", expr.span);
        if (Array.isArray(el)) flatten(el);
        else flat.push(el);
      }
    };
    flatten(slotsRaw);

    const inv: Inventory = [];
    for (const entry of flat) {
      if (entry === null) {
        inv.push("disabled");
        continue;
      }
      if (isSlotValue(entry)) {
        const item = readItem(entry.id, isItem);
        if (typeof item === "string") errors.push({ message: item, span: expr.span });
        else inv.push({ ...item, count: entry.count });
        continue;
      }
      if (typeof entry === "string") {
        if (!entry) {
          inv.push(null);
          continue;
        }
        const [name, countStr = "1"] = splitQuantity(entry);
        const item = readItem(name, isItem);
        const count = Number(countStr);
        if (typeof item === "string") errors.push({ message: item, span: expr.span });
        else if (count < 1 || count > 99)
          errors.push({ message: `"${entry}" needs a quantity from 1 to 99.`, span: expr.span });
        else inv.push({ ...item, count });
        continue;
      }
      errors.push({
        message: `Invalid inventory slot value (${describeValue(entry)}).`,
        span: expr.span,
      });
    }
    return { inventory: inv };
  } catch (e) {
    if (e instanceof EvalError) errors.push({ message: e.message, span: e.span });
    return undefined;
  }
}
