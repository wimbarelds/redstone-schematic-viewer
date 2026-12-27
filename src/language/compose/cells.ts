import { CARTS, RAILS } from "../../minecraft/models/carts";
import { FRAMES } from "../../minecraft/models/frames";
import { MOBS } from "../../minecraft/models/mobs";
import type { Inventory, Stack } from "../../minecraft/items";
import { isBareState, isChest, kindOf, LIQUIDS, type Cell, type Dir } from "../cell";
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
      if (!/^[a-z0-9_]+$/i.test(k) || !/^[a-z0-9_]+$/i.test(v)) {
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

export function parseCellToken(
  token: string,
  notes: number[],
  legend: Map<string, string>,
  isBlock: (id: string) => boolean,
  isItem: (id: string) => boolean,
  span: Span,
  errors: Diagnostic[],
  canWaterlog: (id: string) => boolean,
  allowDirectBlockId = false,
): Cell | null {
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

  if (inWater && !canWaterlog(id)) return fail(`${id} cannot be waterlogged.`);
  const kind = kindOf(id);
  const bare = isBareState(id, state);
  const dir = bare ? "" : state.charAt(0);
  const setting = bare ? state : state.slice(1);
  if (dir && LIQUIDS.has(id)) return fail(`${id} takes a level from 0 (source) to 15.`);
  if (dir && !ALL_DIRS.includes(dir)) return fail("direction must be one of n e s w u d.");
  if (kind) {
    if (!dir && kind.dirs && !kind.optional) {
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
  if (FRAMES.has(id) && setting && !isItem(setting.slice(1))) {
    return fail(`"${setting.slice(1)}" is not a Minecraft item id.`);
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
      const written = cartState.match(/^([neswud])?(?:=([a-z0-9_]+))?$/);
      if (more.length || !written) return fail("a frame is written like If:e or If:e=diamond.");
      const [, frameDir = "s", item = ""] = written;
      if (item && !isItem(item)) return fail(`"${item}" is not a Minecraft item id.`);
      cell.frame = { id: cartId, dir: frameDir, item };
      return cell;
    }
    const cartDir = cartState;
    if (cartId && MOBS.has(cartId)) {
      if (more.length || cartDir.length > 1 || (cartDir && !HORIZONTAL.includes(cartDir))) {
        return fail("a mob can only face n e s w.");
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

export function evalInventoryObject(
  expr: ExprNode,
  env: EvalEnv,
  isItem: (id: string) => boolean,
  errors: Diagnostic[],
): Inventory | undefined {
  try {
    const raw = evalExpr(expr, env);
    if (typeof raw !== "object" || raw === null || Array.isArray(raw) || !("inventory" in raw)) {
      errors.push({
        message: "Note object must look like { inventory: [...] }.",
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
        if (!isItem(entry.id)) {
          errors.push({ message: `"${entry.id}" is not a Minecraft item id.`, span: expr.span });
          continue;
        }
        inv.push({ id: entry.id, count: entry.count } as Stack);
        continue;
      }
      if (typeof entry === "string") {
        if (!entry) {
          inv.push(null);
          continue;
        }
        const m = entry.match(/^(?:minecraft:)?([a-z0-9_]+)(?::(\d+))?$/);
        if (!m) {
          errors.push({
            message: `"${entry}" is not written as item_id:quantity.`,
            span: expr.span,
          });
          continue;
        }
        const [, id, countStr = "1"] = m;
        if (!isItem(id)) {
          errors.push({ message: `"${id}" is not a Minecraft item id.`, span: expr.span });
          continue;
        }
        const count = Number(countStr);
        if (count < 1 || count > 99) {
          errors.push({ message: `"${entry}" needs a quantity from 1 to 99.`, span: expr.span });
          continue;
        }
        inv.push({ id, count });
        continue;
      }
      errors.push({
        message: `Invalid inventory slot value (${describeValue(entry)}).`,
        span: expr.span,
      });
    }
    return inv;
  } catch (e) {
    if (e instanceof EvalError) errors.push({ message: e.message, span: e.span });
    return undefined;
  }
}
