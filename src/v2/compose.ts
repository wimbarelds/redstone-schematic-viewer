import { CARTS, RAILS } from "../carts";
import { FRAMES, type Frame } from "../frames";
import type { Inventory, Stack } from "../items";
import { kindOf, type Cell, type Dir, type Note } from "../parser";
import type {
  ComposeItemNode,
  Diagnostic,
  DocumentNode,
  ExprNode,
  InsertNode,
  OptionsBagNode,
  OverlapMode,
  OverlapPolicy,
  Plane,
  SignedAxis,
  SliceNode,
  Span,
  SubcomponentNode,
} from "./ast";
import { EvalError, describeValue, evalExpr, isSlotValue, parseExpr, type Value } from "./expr";

export type Vec = [number, number, number];

export interface AABB {
  min: Vec;
  max: Vec;
}

export interface CellProvenance {
  /** UTF-16 span of the root `RawCellToken` that produced this block (when from a root slice). */
  cellSpan?: Span;
  /** UTF-16 span of the root `RawGridRow` that produced this block. */
  rowSpan?: Span;
  /** UTF-16 span of the root `SliceNode` that produced this block. */
  sliceSpan?: Span;
  /** Name of the root `slice` (if named). */
  sliceName?: string;
  /** Root `legend:` symbol used to create this block (e.g. "Ob", "Rp"). */
  legendSymbol?: string;
  /** Root `subcomponent` names in the call chain that produced this block. */
  subcomponentNames?: string[];
  /** Root `use:` alias that imported this block. */
  useAlias?: string;
  /** Root `insert` statement spans (in `build:` or local `subcomponent`s) that placed this block. */
  insertSpans?: Span[];
}

export interface PlacedCell {
  pos: Vec;
  cell: Cell;
  /** True on the representative copy (so note badges don't duplicate across repeats). */
  primarySlice: boolean;
  /** Top-level `build:` instance ID that produced this block (for 3D selection & sync). */
  instanceId: string;
  /** Source AST provenance in the root document (for editor caret -> 3D highlighting). */
  provenance?: CellProvenance;
}

export interface PlacedInstance {
  id: string;
  target: string;
  astNode: ComposeItemNode;
  bounds: AABB;
  copyCount: number;
  resolvedParams: Record<string, Value>;
  children: PlacedInstance[];
}

export interface ResolvedParam {
  name: string;
  value: Value;
  defaultValue: Value;
  min?: number;
  max?: number;
  step?: number;
  options?: Value[];
  span: Span;
}

export interface ComposeOptions {
  paramOverrides?: Record<string, Value>;
  resolveSchematic?: (path: string) => DocumentNode | undefined;
  isBlock?: (id: string) => boolean;
  isItem?: (id: string) => boolean;
}

export interface ComposedScene {
  size: Vec;
  /** Where the scene's [0, 0, 0] lies in the coordinates that `at:` is written in. */
  origin: Vec;
  cells: PlacedCell[];
  instances: PlacedInstance[];
  params: ResolvedParam[];
  derived: Record<string, Value>;
  legend: Map<string, string>;
  notes: Map<number, Note>;
  errors: Diagnostic[];
  warnings: Diagnostic[];
}

// ---------------------------------------------------------------------------
// Internal 3D volume representation (min-normalized to [0, 0, 0])
// ---------------------------------------------------------------------------

interface VolumeCell {
  pos: Vec;
  cell: Cell;
  primarySlice: boolean;
  instanceId: string;
  provenance?: CellProvenance;
}

function withProvenance(
  vol: Volume,
  patch: {
    subcomponentName?: string;
    useAlias?: string;
    insertSpan?: Span;
  },
): Volume {
  const cells = new Map<string, VolumeCell>();
  for (const [k, vc] of vol.cells) {
    const prev = vc.provenance ?? {};
    const subcomponentNames = patch.subcomponentName
      ? prev.subcomponentNames
        ? [...prev.subcomponentNames, patch.subcomponentName]
        : [patch.subcomponentName]
      : prev.subcomponentNames;
    const insertSpans = patch.insertSpan
      ? prev.insertSpans
        ? [...prev.insertSpans, patch.insertSpan]
        : [patch.insertSpan]
      : prev.insertSpans;
    cells.set(k, {
      ...vc,
      provenance: {
        ...prev,
        ...(subcomponentNames ? { subcomponentNames } : {}),
        ...(patch.useAlias ? { useAlias: patch.useAlias } : {}),
        ...(insertSpans ? { insertSpans } : {}),
      },
    });
  }
  return { ...vol, cells };
}

interface Volume {
  size: Vec;
  /** Set by containers: what was subtracted to bring the contents to [0, 0, 0]. */
  origin?: Vec;
  cells: Map<string, VolumeCell>;
  /** Exact per-placed-item bounding boxes (so diagonal/L-shaped shapes keep tight bounds). */
  boxes: Array<{ label: string; aabb: AABB }>;
  /** Implicit repeat axis (e.g. "z" for plane: xy, or the stack axis of a subcomponent). */
  implicitAxis?: SignedAxis;
  /** Notes attached to cells inside this volume, keyed by local note number. */
  notes: Map<number, Note>;
  /** Legend entries used by this volume (blockId -> symbol or auto-symbol). */
  legend: Map<string, string>;
  instances: PlacedInstance[];
}

const MAX_REPEAT_COPIES = 4096;
/** Nested repeats multiply, so the total is limited too. */
const MAX_BLOCKS = 50_000;
const HORIZONTAL = "nesw";
const ALL_DIRS = "neswud";

const keyOf = (x: number, y: number, z: number) => `${x},${y},${z}`;

function aabbIntersects(a: AABB, b: AABB): boolean {
  return (
    a.min[0] <= b.max[0] &&
    b.min[0] <= a.max[0] &&
    a.min[1] <= b.max[1] &&
    b.min[1] <= a.max[1] &&
    a.min[2] <= b.max[2] &&
    b.min[2] <= a.max[2]
  );
}

function pointInAabb(p: Vec, b: AABB): boolean {
  return (
    p[0] >= b.min[0] &&
    p[0] <= b.max[0] &&
    p[1] >= b.min[1] &&
    p[1] <= b.max[1] &&
    p[2] >= b.min[2] &&
    p[2] <= b.max[2]
  );
}

function shiftAabb(aabb: AABB, [dx, dy, dz]: Vec): AABB {
  return {
    min: [aabb.min[0] + dx, aabb.min[1] + dy, aabb.min[2] + dz],
    max: [aabb.max[0] + dx, aabb.max[1] + dy, aabb.max[2] + dz],
  };
}

function unionAabbs(boxes: AABB[]): AABB {
  if (boxes.length === 0) return { min: [0, 0, 0], max: [0, 0, 0] };
  let minX = Infinity,
    minY = Infinity,
    minZ = Infinity;
  let maxX = -Infinity,
    maxY = -Infinity,
    maxZ = -Infinity;
  for (const b of boxes) {
    if (b.min[0] < minX) minX = b.min[0];
    if (b.min[1] < minY) minY = b.min[1];
    if (b.min[2] < minZ) minZ = b.min[2];
    if (b.max[0] > maxX) maxX = b.max[0];
    if (b.max[1] > maxY) maxY = b.max[1];
    if (b.max[2] > maxZ) maxZ = b.max[2];
  }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

// ---------------------------------------------------------------------------
// Directional transforms (rotate CW around Y, flip X, flip Z)
// ---------------------------------------------------------------------------

const CW: Record<Dir, Dir> = { n: "e", e: "s", s: "w", w: "n", u: "u", d: "d" };
const FLIP_X_DIR: Record<Dir, Dir> = { n: "n", s: "s", e: "w", w: "e", u: "u", d: "d" };
const FLIP_Z_DIR: Record<Dir, Dir> = { n: "s", s: "n", e: "e", w: "w", u: "u", d: "d" };

function transformDir(dir: Dir | "", fn: (d: Dir) => Dir): Dir | "" {
  return dir ? fn(dir) : "";
}

const PROP_DIRS: Record<string, Dir> = {
  north: "n",
  east: "e",
  south: "s",
  west: "w",
  up: "u",
  down: "d",
};
const DIR_PROPS = Object.fromEntries(
  Object.entries(PROP_DIRS).map(([name, dir]) => [dir, name]),
) as Record<Dir, string>;

/** A rail's `shape` names its two ends, north or south first for a curve, or the way it climbs. */
function turnRailShape(shape: string, turn: (name: string) => string): string {
  const ends = shape.split("_");
  if (ends[0] === "ascending") return `ascending_${turn(ends[1])}`;
  const [a, b] = ends.map(turn);
  const northSouth = (d: string) => d === "north" || d === "south";
  if (northSouth(a) && northSouth(b)) return "north_south";
  if (!northSouth(a) && !northSouth(b)) return "east_west";
  return northSouth(a) ? `${a}_${b}` : `${b}_${a}`;
}

const RAIL_SHAPE =
  /^(ascending_(north|east|south|west)|(north|east|south|west)_(north|east|south|west))$/;

/** Turns the raw block states that name directions along with the block. */
function transformRawProps(
  props: Record<string, string>,
  fn: (d: Dir) => Dir,
): Record<string, string> {
  const turn = (name: string) =>
    Object.hasOwn(PROP_DIRS, name) ? DIR_PROPS[fn(PROP_DIRS[name])] : name;
  return Object.fromEntries(
    Object.entries(props).map(([key, value]) => {
      if (key === "facing") return [key, turn(value)];
      // A crafter's or jigsaw's two directions, such as "east_up".
      if (key === "orientation") return [key, value.split("_").map(turn).join("_")];
      // Stairs have a `shape` too, but theirs names no direction.
      if (key === "shape" && RAIL_SHAPE.test(value)) return [key, turnRailShape(value, turn)];
      if (key === "axis" && (value === "x" || value === "z")) {
        const turned = fn(value === "x" ? "e" : "s");
        return [key, turned === "e" || turned === "w" ? "x" : "z"];
      }
      return [turn(key), value];
    }),
  );
}

function transformCellDirs(cell: Cell, fn: (d: Dir) => Dir): Cell {
  let dir = transformDir(cell.dir, fn);
  let setting = cell.setting;

  // Curved rail: "ne", "nw", "se", "sw" -> transform both endpoints, canonicalize n/s first.
  if (
    cell.id === "rail" &&
    (cell.dir === "n" || cell.dir === "s") &&
    (cell.setting === "e" || cell.setting === "w")
  ) {
    const a = fn(cell.dir);
    const b = fn(cell.setting as Dir);
    if (a === "n" || a === "s") {
      dir = a;
      setting = b;
    } else {
      dir = b;
      setting = a;
    }
  } else if (cell.id === "chest" && cell.setting && HORIZONTAL.includes(cell.setting)) {
    setting = fn(cell.setting as Dir);
  }

  const cart = cell.cart ? { ...cell.cart, dir: transformDir(cell.cart.dir, fn) } : undefined;
  const frame: Frame | undefined = cell.frame
    ? { ...cell.frame, dir: transformDir(cell.frame.dir as Dir, fn) }
    : undefined;

  const rawProps = cell.rawProps && transformRawProps(cell.rawProps, fn);

  return { ...cell, dir, setting, cart, frame, ...(rawProps && { rawProps }) };
}

function rotateVolumeCWOnce(vol: Volume): Volume {
  const [W, H, D] = vol.size;
  const cells = new Map<string, VolumeCell>();
  for (const vc of vol.cells.values()) {
    const [x, y, z] = vc.pos;
    const nx = D - 1 - z;
    const nz = x;
    cells.set(keyOf(nx, y, nz), {
      ...vc,
      pos: [nx, y, nz],
      cell: transformCellDirs(vc.cell, (d) => CW[d]),
    });
  }
  const boxes = vol.boxes.map(({ label, aabb }) => ({
    label,
    aabb: {
      min: [D - 1 - aabb.max[2], aabb.min[1], aabb.min[0]] as Vec,
      max: [D - 1 - aabb.min[2], aabb.max[1], aabb.max[0]] as Vec,
    },
  }));
  const rotateAxis = (a?: SignedAxis): SignedAxis | undefined => {
    if (!a) return undefined;
    const map: Record<SignedAxis, SignedAxis> = {
      x: "z",
      z: "-x",
      "-x": "-z",
      "-z": "x",
      y: "y",
      "-y": "-y",
    };
    return map[a];
  };
  return {
    ...vol,
    size: [D, H, W],
    cells,
    boxes,
    implicitAxis: rotateAxis(vol.implicitAxis),
  };
}

function flipVolume(vol: Volume, axis: "x" | "z"): Volume {
  const [W, H, D] = vol.size;
  const fn = axis === "x" ? (d: Dir) => FLIP_X_DIR[d] : (d: Dir) => FLIP_Z_DIR[d];
  const cells = new Map<string, VolumeCell>();
  for (const vc of vol.cells.values()) {
    const [x, y, z] = vc.pos;
    const nx = axis === "x" ? W - 1 - x : x;
    const nz = axis === "z" ? D - 1 - z : z;
    cells.set(keyOf(nx, y, nz), {
      ...vc,
      pos: [nx, y, nz],
      cell: transformCellDirs(vc.cell, fn),
    });
  }
  const boxes = vol.boxes.map(({ label, aabb }) => ({
    label,
    aabb:
      axis === "x"
        ? {
            min: [W - 1 - aabb.max[0], aabb.min[1], aabb.min[2]] as Vec,
            max: [W - 1 - aabb.min[0], aabb.max[1], aabb.max[2]] as Vec,
          }
        : {
            min: [aabb.min[0], aabb.min[1], D - 1 - aabb.max[2]] as Vec,
            max: [aabb.max[0], aabb.max[1], D - 1 - aabb.min[2]] as Vec,
          },
  }));
  const flipAxis = (a?: SignedAxis): SignedAxis | undefined => {
    if (!a) return undefined;
    if (axis === "x") return a === "x" ? "-x" : a === "-x" ? "x" : a;
    return a === "z" ? "-z" : a === "-z" ? "z" : a;
  };
  return {
    ...vol,
    size: [W, H, D],
    cells,
    boxes,
    implicitAxis: flipAxis(vol.implicitAxis),
  };
}

function applyTransforms(
  vol: Volume,
  rotateDeg: 0 | 90 | 180 | 270,
  flips: Array<"x" | "z">,
): Volume {
  let out = vol;
  const turns = (rotateDeg / 90) % 4;
  for (let t = 0; t < turns; t++) out = rotateVolumeCWOnce(out);
  for (const f of flips) out = flipVolume(out, f);
  return out;
}

// ---------------------------------------------------------------------------
// Option readers (supporting bare enum idents or strings)
// ---------------------------------------------------------------------------

function getOpt(bag: OptionsBagNode | undefined, key: string): ExprNode | undefined {
  return bag?.entries.find((e) => e.key === key)?.value;
}

function readKeyword(node: ExprNode): string | null {
  if (node.kind === "ident") return node.name;
  if (node.kind === "string") return node.value;
  if (node.kind === "unary" && node.op === "-" && node.operand.kind === "ident") {
    return "-" + node.operand.name;
  }
  return null;
}

function readPlane(node: ExprNode | undefined, errors: Diagnostic[]): Plane {
  if (!node) return "xy";
  const kw = readKeyword(node)?.toLowerCase();
  if (kw === "xy") return "xy";
  if (kw === "xz") return "xz";
  if (kw === "zy" || kw === "yz") return "zy";
  errors.push({
    message: `Invalid plane "${kw ?? ""}" (expected xy, xz, or zy).`,
    span: node.span,
  });
  return "xy";
}

function readSignedAxis(node: ExprNode, errors: Diagnostic[]): SignedAxis | null {
  const kw = readKeyword(node)?.toLowerCase().replace(/^\+/, "");
  if (kw === "x" || kw === "-x" || kw === "y" || kw === "-y" || kw === "z" || kw === "-z") {
    return kw;
  }
  errors.push({
    message: `Invalid axis "${kw ?? ""}" (expected x, -x, y, -y, z, or -z).`,
    span: node.span,
  });
  return null;
}

function readRotate(
  node: ExprNode | undefined,
  vars: Record<string, Value>,
  errors: Diagnostic[],
): 0 | 90 | 180 | 270 {
  if (!node) return 0;
  if (node.kind === "angle") return node.degrees;
  if (node.kind === "string") {
    const m = node.value.trim().match(/^(\d+)(ccw|cw)?$/i);
    if (m) {
      const deg = Number(m[1]);
      if (deg === 0 || deg === 90 || deg === 180 || deg === 270) {
        return (m[2]?.toLowerCase() === "ccw" ? (360 - deg) % 360 : deg) as 0 | 90 | 180 | 270;
      }
    }
    errors.push({
      message: `Invalid rotate "${node.value}" (expected 0, 90, 180, 270, 90cw, 90ccw, etc.).`,
      span: node.span,
    });
    return 0;
  }
  try {
    const v = evalExpr(node, { vars });
    if (typeof v === "number" && (v === 0 || v === 90 || v === 180 || v === 270)) {
      return v as 0 | 90 | 180 | 270;
    }
    errors.push({
      message: `rotate must be 0, 90, 180, or 270 (got ${describeValue(v)}).`,
      span: node.span,
    });
  } catch (e) {
    if (e instanceof EvalError) errors.push({ message: e.message, span: e.span });
  }
  return 0;
}

function readFlips(node: ExprNode | undefined, errors: Diagnostic[]): Array<"x" | "z"> {
  if (!node) return [];
  const items = node.kind === "array" ? node.elements : [node];
  const out: Array<"x" | "z"> = [];
  for (const item of items) {
    const kw = readKeyword(item)?.toLowerCase();
    if (kw === "x" || kw === "z") out.push(kw);
    else {
      errors.push({
        message: `Invalid flip "${kw ?? ""}" (expected x, z, or [x, z]).`,
        span: item.span,
      });
    }
  }
  return out;
}

function readOverlapPolicy(
  node: ExprNode | undefined,
  fallback: OverlapPolicy,
  errors: Diagnostic[],
): OverlapPolicy {
  if (!node) return fallback;
  const kw = readKeyword(node)?.toLowerCase();
  if (kw === "error" || kw === "replace" || kw === "keep") return kw;
  if (kw === "dont-replace") return "keep";
  errors.push({
    message: `Invalid overlap policy "${kw ?? ""}" (expected error, replace, or keep).`,
    span: node.span,
  });
  return fallback;
}

function readOverlapMode(
  node: ExprNode | undefined,
  fallback: OverlapMode,
  errors: Diagnostic[],
): OverlapMode {
  if (!node) return fallback;
  const kw = readKeyword(node)?.toLowerCase();
  if (kw === "bounding-box" || kw === "non-air") return kw;
  errors.push({
    message: `Invalid overlap-mode "${kw ?? ""}" (expected bounding-box or non-air).`,
    span: node.span,
  });
  return fallback;
}

function readVec3(
  node: ExprNode,
  vars: Record<string, Value>,
  label: string,
  errors: Diagnostic[],
): Vec | null {
  try {
    const val = evalExpr(node, { vars });
    if (
      Array.isArray(val) &&
      val.length === 3 &&
      val.every((v) => typeof v === "number" && Number.isFinite(v))
    ) {
      return [
        Math.round(val[0] as number),
        Math.round(val[1] as number),
        Math.round(val[2] as number),
      ];
    }
    errors.push({
      message: `${label} must be a 3-number coordinate [x, y, z].`,
      span: node.span,
    });
  } catch (e) {
    if (e instanceof EvalError) errors.push({ message: e.message, span: e.span });
  }
  return null;
}

// ---------------------------------------------------------------------------
// Cell token parsing (supporting {expr} interpolation inside tokens)
// ---------------------------------------------------------------------------

function interpolateToken(
  raw: string,
  vars: Record<string, Value>,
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
      const val = evalExpr(parsed.node, { vars });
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

function parseCellToken(
  token: string,
  notes: number[],
  legend: Map<string, string>,
  isBlock: (id: string) => boolean,
  isItem: (id: string) => boolean,
  span: Span,
  errors: Diagnostic[],
  allowDirectBlockId = false,
): Cell | null {
  if (token === ".") return null;
  const fail = (message: string) => {
    errors.push({ message: `Line ${span.line} "${token}": ${message}`, span });
    return null;
  };
  const [rawBase, rider, ...rest] = token.split("+");
  if (rest.length) {
    return fail("a cell holds at most one rider, a minecart on a rail or an item frame.");
  }
  const { clean: base, rawProps } = extractRawProps(rawBase, span, errors);
  const cleanBase = base.replace(/^minecraft:/, "");
  const m = cleanBase.match(/^([^:]+)(?::(.*))?$/);
  if (!m) return fail("cannot be read.");
  const [, symbol, state = ""] = m;

  let id = legend.get(symbol);
  if (!id && allowDirectBlockId && isBlock(symbol)) {
    id = symbol;
  }
  if (!id) return fail(`"${symbol}" is not in the legend.`);

  const kind = kindOf(id);
  const bare =
    (id === "redstone_wire" && state.startsWith("*")) ||
    (id === "crafter" && state.startsWith("*")) ||
    (id.endsWith("copper_bulb") && state.startsWith("*")) ||
    (id === "note_block" && state.startsWith("*")) ||
    (id.endsWith("_trapdoor") && state.startsWith("*")) ||
    (FRAMES.has(id) && state.startsWith("="));
  const dir = bare ? "" : state.charAt(0);
  const setting = bare ? state : state.slice(1);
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
      return fail(`"${setting}" is not a valid setting for ${id}.`);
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
  const across = (d: string) => ("ns".includes(d) ? "ew" : "ns");
  if (id === "chest" && setting && !across(dir).includes(setting)) {
    return fail("a chest joins to one of its sides, not its front or back.");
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
    ...(rawProps && { rawProps }),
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
    if (!RAILS.has(id)) return fail("only a rail can have a minecart on it.");
    if (!cartId || !CARTS.has(cartId)) return fail(`"${cartSymbol}" is not a minecart.`);
    if (more.length || cartDir.length > 1 || (cartDir && !HORIZONTAL.includes(cartDir))) {
      return fail("a minecart can only face n e s w.");
    }
    cell.cart = { id: cartId, dir: cartDir as Dir | "" };
  }

  return cell;
}

// ---------------------------------------------------------------------------
// Inventory note evaluation
// ---------------------------------------------------------------------------

function evalInventoryObject(
  expr: ExprNode,
  vars: Record<string, Value>,
  isItem: (id: string) => boolean,
  errors: Diagnostic[],
): Inventory | undefined {
  try {
    const raw = evalExpr(expr, { vars });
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
    const flatten = (arr: Value[]) => {
      for (const el of arr) {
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

// ---------------------------------------------------------------------------
// Volume merging with overlap & overlap-mode rules
// ---------------------------------------------------------------------------

function mergeVolumeInto(
  targetCells: Map<string, VolumeCell>,
  targetBoxes: Array<{ label: string; aabb: AABB }>,
  incoming: Volume,
  offset: Vec,
  label: string,
  policy: OverlapPolicy,
  mode: OverlapMode,
  isPrimaryCopy: boolean,
  instanceId: string | undefined,
  noteRemap: Map<number, number>,
  span: Span,
  errors: Diagnostic[],
): AABB[] {
  const shiftedBoxes = incoming.boxes.map((b) => ({
    label,
    aabb: shiftAabb(b.aabb, offset),
  }));
  const incomingAabbs = shiftedBoxes.map((b) => b.aabb);

  const touching =
    targetBoxes.length > 0 &&
    incomingAabbs.length > 0 &&
    aabbIntersects(unionAabbs(targetBoxes.map((b) => b.aabb)), unionAabbs(incomingAabbs));

  // Bounding-box mode checks
  if (mode === "bounding-box" && touching) {
    if (policy === "error") {
      for (const inBox of shiftedBoxes) {
        for (const exBox of targetBoxes) {
          if (aabbIntersects(inBox.aabb, exBox.aabb)) {
            errors.push({
              message: `Line ${span.line}: "${label}" overlaps "${exBox.label}" (bounding-box conflict).`,
              span,
            });
            return incomingAabbs;
          }
        }
      }
    } else if (policy === "replace") {
      // Carve out all existing blocks inside any incoming bounding box (including incoming air).
      for (const [k, vc] of targetCells) {
        if (incomingAabbs.some((b) => pointInAabb(vc.pos, b))) {
          targetCells.delete(k);
        }
      }
    }
  }

  // Write cells
  for (const vc of incoming.cells.values()) {
    const pos: Vec = [vc.pos[0] + offset[0], vc.pos[1] + offset[1], vc.pos[2] + offset[2]];
    const k = keyOf(pos[0], pos[1], pos[2]);
    const existing = targetCells.get(k);

    if (mode === "bounding-box" && policy === "keep" && touching) {
      if (targetBoxes.some((b) => pointInAabb(pos, b.aabb))) continue;
    } else if (mode === "non-air") {
      if (existing) {
        if (policy === "error") {
          errors.push({
            message: `Line ${span.line}: "${label}" overlaps an existing block at [${pos[0]}, ${pos[1]}, ${pos[2]}].`,
            span,
          });
          return incomingAabbs;
        }
        if (policy === "keep") continue;
      }
    }

    const remappedNotes = vc.cell.notes.map((n) => noteRemap.get(n) ?? n);
    targetCells.set(k, {
      pos,
      cell:
        remappedNotes.length === vc.cell.notes.length &&
        remappedNotes.every((n, i) => n === vc.cell.notes[i])
          ? vc.cell
          : { ...vc.cell, notes: remappedNotes },
      primarySlice: vc.primarySlice && isPrimaryCopy,
      instanceId: instanceId ?? vc.instanceId,
      provenance: vc.provenance,
    });
  }

  for (const box of shiftedBoxes) targetBoxes.push(box);
  return incomingAabbs;
}

// ---------------------------------------------------------------------------
// Repeat expansion (scalar, axis map, vector list)
// ---------------------------------------------------------------------------

interface RepeatDimSpec {
  count: number;
  /** Computes displacement for copy index `k` (0..count-1), returning cumulative offset for that dim. */
  offsetsFor(size: Vec, vars: Record<string, Value>, errors: Diagnostic[]): Vec[];
}

function axisUnit(axis: SignedAxis): Vec {
  switch (axis) {
    case "x":
      return [1, 0, 0];
    case "-x":
      return [-1, 0, 0];
    case "y":
      return [0, 1, 0];
    case "-y":
      return [0, -1, 0];
    case "z":
      return [0, 0, 1];
    case "-z":
      return [0, 0, -1];
  }
}

function axisSize(axis: SignedAxis, size: Vec): number {
  if (axis === "x" || axis === "-x") return size[0];
  if (axis === "y" || axis === "-y") return size[1];
  return size[2];
}

function parseRepeatDims(
  bag: OptionsBagNode | undefined,
  implicitAxis: SignedAxis | undefined,
  size: Vec,
  baseVars: Record<string, Value>,
  errors: Diagnostic[],
): RepeatDimSpec[] {
  const repeatExpr = getOpt(bag, "repeat");
  if (!repeatExpr) return [];

  const sizeVars: Record<string, Value> = {
    ...baseVars,
    "size-x": size[0],
    "size-y": size[1],
    "size-z": size[2],
  };

  const stepBagExpr = getOpt(bag, "repeat-step");
  const gapBagExpr = getOpt(bag, "repeat-gap");

  const readCount = (expr: ExprNode): number => {
    try {
      const v = evalExpr(expr, { vars: sizeVars });
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0) {
        errors.push({
          message: `Repeat count must be a non-negative number (got ${describeValue(v)}).`,
          span: expr.span,
        });
        return 1;
      }
      return Math.floor(v);
    } catch (e) {
      if (e instanceof EvalError) errors.push({ message: e.message, span: e.span });
      return 1;
    }
  };

  const makeAxisDim = (
    axis: SignedAxis,
    count: number,
    stepExpr: ExprNode | undefined,
    gapExpr: ExprNode | undefined,
  ): RepeatDimSpec => {
    if (stepExpr && gapExpr) {
      errors.push({
        message: `Cannot set both repeat-step and repeat-gap for axis "${axis}".`,
        span: gapExpr.span,
      });
    }
    const unit = axisUnit(axis);
    const dimSize = axisSize(axis, size);
    return {
      count,
      offsetsFor(_sz, vars, errs) {
        const res: Vec[] = [];
        let acc: Vec = [0, 0, 0];
        for (let k = 0; k < count; k++) {
          if (k === 0) {
            res.push([0, 0, 0]);
            continue;
          }
          const iterVars: Record<string, Value> = {
            ...vars,
            "size-x": size[0],
            "size-y": size[1],
            "size-z": size[2],
            "repeat-index": k,
            i: k,
          };
          let delta: Vec = [unit[0] * dimSize, unit[1] * dimSize, unit[2] * dimSize];
          if (stepExpr) {
            try {
              const sv = evalExpr(stepExpr, { vars: iterVars });
              if (typeof sv === "number") {
                delta = [
                  unit[0] * Math.round(sv),
                  unit[1] * Math.round(sv),
                  unit[2] * Math.round(sv),
                ];
              } else if (
                Array.isArray(sv) &&
                sv.length === 3 &&
                sv.every((n) => typeof n === "number")
              ) {
                delta = [
                  Math.round(sv[0] as number),
                  Math.round(sv[1] as number),
                  Math.round(sv[2] as number),
                ];
              } else {
                errs.push({
                  message: `repeat-step must be a number or [dx, dy, dz] vector.`,
                  span: stepExpr.span,
                });
              }
            } catch (e) {
              if (e instanceof EvalError) errs.push({ message: e.message, span: e.span });
            }
          } else if (gapExpr) {
            try {
              const gv = evalExpr(gapExpr, { vars: iterVars });
              if (typeof gv === "number") {
                const stride = dimSize + Math.round(gv);
                delta = [unit[0] * stride, unit[1] * stride, unit[2] * stride];
              } else {
                errs.push({
                  message: `repeat-gap must be a number.`,
                  span: gapExpr.span,
                });
              }
            } catch (e) {
              if (e instanceof EvalError) errs.push({ message: e.message, span: e.span });
            }
          }
          acc = [acc[0] + delta[0], acc[1] + delta[1], acc[2] + delta[2]];
          res.push(acc);
        }
        return res;
      },
    };
  };

  // Form 3: Vector list: `repeat: [{ count: 8, step: [1, 0, 1] }, ...]`
  if (repeatExpr.kind === "array") {
    const dims: RepeatDimSpec[] = [];
    for (const el of repeatExpr.elements) {
      if (el.kind !== "object") {
        errors.push({
          message:
            "Each entry in repeat: [...] must be an object like { count: 8, step: [1, 0, 1] }.",
          span: el.span,
        });
        continue;
      }
      const getField = (k: string) => el.entries.find((e) => e.key === k)?.value;
      const countExpr = getField("count");
      if (!countExpr) {
        errors.push({ message: 'repeat entry requires "count".', span: el.span });
        continue;
      }
      const count = readCount(countExpr);
      const stepExpr = getField("step");
      const offsetExpr = getField("offset");
      const gapExpr = getField("gap");
      const axisExpr = getField("axis");
      if (stepExpr && offsetExpr) {
        errors.push({
          message: 'repeat entry cannot set both "step" and "offset".',
          span: offsetExpr.span,
        });
      }
      if (offsetExpr) {
        dims.push({
          count,
          offsetsFor(_sz, vars, errs) {
            const out: Vec[] = [];
            for (let k = 0; k < count; k++) {
              const iterVars: Record<string, Value> = {
                ...vars,
                "size-x": size[0],
                "size-y": size[1],
                "size-z": size[2],
                "repeat-index": k,
                i: k,
              };
              const v = readVec3(offsetExpr, iterVars, "repeat offset", errs);
              out.push(v ?? [0, 0, 0]);
            }
            return out;
          },
        });
      } else if (stepExpr) {
        dims.push({
          count,
          offsetsFor(_sz, vars, errs) {
            const out: Vec[] = [];
            let acc: Vec = [0, 0, 0];
            for (let k = 0; k < count; k++) {
              if (k === 0) {
                out.push([0, 0, 0]);
                continue;
              }
              const iterVars: Record<string, Value> = {
                ...vars,
                "size-x": size[0],
                "size-y": size[1],
                "size-z": size[2],
                "repeat-index": k,
                i: k,
              };
              const v = readVec3(stepExpr, iterVars, "repeat step", errs);
              const d = v ?? [0, 0, 0];
              acc = [acc[0] + d[0], acc[1] + d[1], acc[2] + d[2]];
              out.push(acc);
            }
            return out;
          },
        });
      } else {
        const axis = axisExpr ? readSignedAxis(axisExpr, errors) : implicitAxis;
        if (!axis) {
          errors.push({
            message: 'repeat entry needs "step", "offset", or "axis".',
            span: el.span,
          });
          continue;
        }
        dims.push(makeAxisDim(axis, count, undefined, gapExpr));
      }
    }
    return dims;
  }

  // Form 2: Axis map: `repeat: { x: 3, -z: width }`
  if (repeatExpr.kind === "object") {
    const stepMap = stepBagExpr?.kind === "object" ? stepBagExpr.entries : [];
    const gapMap = gapBagExpr?.kind === "object" ? gapBagExpr.entries : [];
    const dims: RepeatDimSpec[] = [];
    for (const entry of repeatExpr.entries) {
      const k = entry.key.toLowerCase().replace(/^\+/, "");
      if (k !== "x" && k !== "-x" && k !== "y" && k !== "-y" && k !== "z" && k !== "-z") {
        errors.push({
          message: `Invalid repeat axis "${entry.key}" (expected x, -x, y, -y, z, or -z).`,
          span: entry.keySpan,
        });
        continue;
      }
      const axis = k as SignedAxis;
      const baseAxis = axis.replace(/^-/, "");
      const stepExpr =
        stepMap.find((e) => e.key.toLowerCase().replace(/^\+/, "") === axis)?.value ??
        stepMap.find((e) => e.key.toLowerCase().replace(/^\+/, "") === baseAxis)?.value;
      const gapExpr =
        gapMap.find((e) => e.key.toLowerCase().replace(/^\+/, "") === axis)?.value ??
        gapMap.find((e) => e.key.toLowerCase().replace(/^\+/, "") === baseAxis)?.value;
      dims.push(makeAxisDim(axis, readCount(entry.value), stepExpr, gapExpr));
    }
    return dims;
  }

  // Form 1: Scalar `repeat: 5` along implicit axis
  if (!implicitAxis) {
    errors.push({
      message:
        'Scalar "repeat: N" requires a slice plane or parent stack axis. Use repeat: { x: N } or repeat: [{ count: N, step: [...] }].',
      span: repeatExpr.span,
    });
    return [];
  }
  const scalarStep = stepBagExpr && stepBagExpr.kind !== "object" ? stepBagExpr : undefined;
  const scalarGap = gapBagExpr && gapBagExpr.kind !== "object" ? gapBagExpr : undefined;
  return [makeAxisDim(implicitAxis, readCount(repeatExpr), scalarStep, scalarGap)];
}

function expandRepeatOffsets(
  dims: RepeatDimSpec[],
  size: Vec,
  vars: Record<string, Value>,
  span: Span,
  errors: Diagnostic[],
): Vec[] {
  if (dims.length === 0) return [[0, 0, 0]];
  let total = 1;
  for (const d of dims) {
    if (d.count === 0) return [];
    total *= d.count;
    if (total > MAX_REPEAT_COPIES) {
      errors.push({
        message: `Repeat expands to more than ${MAX_REPEAT_COPIES} copies.`,
        span,
      });
      return [[0, 0, 0]];
    }
  }
  const perDim = dims.map((d) => d.offsetsFor(size, vars, errors));
  let acc: Vec[] = [[0, 0, 0]];
  for (const offsets of perDim) {
    const next: Vec[] = [];
    for (const base of acc) {
      for (const delta of offsets) {
        next.push([base[0] + delta[0], base[1] + delta[1], base[2] + delta[2]]);
      }
    }
    acc = next;
  }
  return acc;
}

// ---------------------------------------------------------------------------
// Main document composition
// ---------------------------------------------------------------------------

export function composeDocument(doc: DocumentNode, opts: ComposeOptions = {}): ComposedScene {
  const isBlock = opts.isBlock ?? (() => true);
  const isItem = opts.isItem ?? (() => true);
  const errors: Diagnostic[] = [...doc.errors];
  const warnings: Diagnostic[] = [...doc.warnings];
  let instanceCounter = 0;

  const composeInternal = (
    curDoc: DocumentNode,
    paramOverrides: Record<string, Value>,
    activeStack: Set<string>,
    docKey: string,
    isRoot: boolean,
  ): {
    volume: Volume;
    resolvedParams: ResolvedParam[];
    derived: Record<string, Value>;
  } => {
    const vars: Record<string, Value> = {};
    const resolvedParams: ResolvedParam[] = [];

    // 1. Evaluate params
    for (const p of curDoc.params) {
      let defVal: Value = 0;
      try {
        defVal = evalExpr(p.defaultValue, { vars });
      } catch (e) {
        if (e instanceof EvalError) errors.push({ message: e.message, span: e.span });
      }

      let min: number | undefined;
      let max: number | undefined;
      let step: number | undefined;
      let options: Value[] | undefined;

      const minExpr = getOpt(p.options, "min");
      const maxExpr = getOpt(p.options, "max");
      const stepExpr = getOpt(p.options, "step");
      const optsExpr = getOpt(p.options, "options");
      try {
        if (minExpr) {
          const v = evalExpr(minExpr, { vars });
          if (typeof v === "number") min = v;
        }
        if (maxExpr) {
          const v = evalExpr(maxExpr, { vars });
          if (typeof v === "number") max = v;
        }
        if (stepExpr) {
          const v = evalExpr(stepExpr, { vars });
          if (typeof v === "number") step = v;
        }
        if (optsExpr) {
          const v = evalExpr(optsExpr, { vars });
          if (Array.isArray(v)) options = v;
        }
      } catch (e) {
        if (e instanceof EvalError) errors.push({ message: e.message, span: e.span });
      }

      let value = Object.hasOwn(paramOverrides, p.name) ? paramOverrides[p.name] : defVal;
      if (typeof value === "number") {
        if (min !== undefined && value < min) {
          warnings.push({
            message: `Parameter "${p.name}" (${value}) is below min (${min}); clamped to ${min}.`,
            span: p.span,
          });
          value = min;
        }
        if (max !== undefined && value > max) {
          warnings.push({
            message: `Parameter "${p.name}" (${value}) exceeds max (${max}); clamped to ${max}.`,
            span: p.span,
          });
          value = max;
        }
      }

      vars[p.name] = value;
      resolvedParams.push({
        name: p.name,
        value,
        defaultValue: defVal,
        min,
        max,
        step,
        options,
        span: p.span,
      });
    }

    // 2. Bind `use:` aliases as string variables so `insert clock` resolves cleanly.
    const usePaths = new Map<string, string>();
    for (const u of curDoc.uses) {
      vars[u.alias] = u.path;
      usePaths.set(u.alias, u.path);
    }

    // 3. Evaluate `derived:`
    const derived: Record<string, Value> = {};
    for (const d of curDoc.derived) {
      try {
        const val = evalExpr(d.expr, { vars });
        vars[d.name] = val;
        derived[d.name] = val;
      } catch (e) {
        if (e instanceof EvalError) errors.push({ message: e.message, span: e.span });
      }
    }

    // 4. Build legend & evaluate notes for this document
    const legend = new Map<string, string>();
    const blockToSymbol = new Map<string, string>();
    for (const l of curDoc.legend) {
      legend.set(l.symbol, l.blockId);
      if (!blockToSymbol.has(l.blockId)) blockToSymbol.set(l.blockId, l.symbol);
    }

    const docNotes = new Map<number, Note>();
    for (const n of curDoc.notes) {
      const inventory = n.inventoryExpr
        ? evalInventoryObject(n.inventoryExpr, vars, isItem, errors)
        : undefined;
      docNotes.set(n.number, { text: n.text, inventory });
    }

    // 5. Helper to build a Volume from a SliceNode
    const buildSliceVolume = (slice: SliceNode, instanceId: string): Volume => {
      const plane = readPlane(getOpt(slice.options, "plane"), errors);
      const implicitAxis: SignedAxis = plane === "xy" ? "z" : plane === "xz" ? "y" : "x";
      const numLayers = Math.max(1, slice.layers.length);
      const maxRows = Math.max(1, ...slice.layers.map((layer) => layer.length));
      const maxCols = Math.max(
        1,
        ...slice.layers.flatMap((layer) => layer.map((row) => row.cells.length)),
      );
      const size: Vec =
        plane === "xy"
          ? [maxCols, maxRows, numLayers]
          : plane === "xz"
            ? [maxCols, numLayers, maxRows]
            : [numLayers, maxRows, maxCols];

      const cells = new Map<string, VolumeCell>();
      const usedNotes = new Map<number, Note>();
      const usedLegend = new Map<string, string>();

      slice.layers.forEach((layer, k) => {
        const layerRows = layer.length;
        const primaryLayer = k === slice.layers.length - 1;
        layer.forEach((row, r) => {
          row.cells.forEach((tok, c) => {
            const expandedToken = interpolateToken(tok.raw, vars, tok.span, errors);
            const cell = parseCellToken(
              expandedToken,
              tok.notes,
              legend,
              isBlock,
              isItem,
              tok.span,
              errors,
              false,
            );
            if (!cell) return;
            for (const noteNum of cell.notes) {
              const note = docNotes.get(noteNum);
              if (note) usedNotes.set(noteNum, note);
              else {
                warnings.push({
                  message: `Line ${tok.span.line}: note ${noteNum} has no entry under notes:.`,
                  span: tok.span,
                });
              }
            }
            const sym = blockToSymbol.get(cell.id) ?? cell.id;
            usedLegend.set(sym, cell.id);
            const rawHead = expandedToken.split("+")[0]?.split("[")[0]?.split(":")[0] ?? "";
            const pos: Vec =
              plane === "xy"
                ? [c, layerRows - 1 - r, k]
                : plane === "xz"
                  ? [c, k, r]
                  : [k, layerRows - 1 - r, c];
            cells.set(keyOf(pos[0], pos[1], pos[2]), {
              pos,
              cell,
              primarySlice: primaryLayer,
              instanceId,
              provenance: isRoot
                ? {
                    cellSpan: tok.span,
                    rowSpan: row.span,
                    sliceSpan: slice.span,
                    sliceName: slice.name,
                    legendSymbol: legend.has(rawHead) ? rawHead : undefined,
                  }
                : undefined,
            });
          });
        });
      });

      const aabb: AABB = { min: [0, 0, 0], max: [size[0] - 1, size[1] - 1, size[2] - 1] };
      return {
        size,
        cells,
        boxes: [{ label: slice.name ?? "slice", aabb }],
        implicitAxis,
        notes: usedNotes,
        legend: usedLegend,
        instances: [],
      };
    };

    // Index named slices and subcomponents
    const sliceMap = new Map<string, SliceNode>();
    for (const s of curDoc.slices) {
      if (s.name) sliceMap.set(s.name, s);
    }
    const subMap = new Map<string, SubcomponentNode>();
    for (const sub of curDoc.subcomponents) {
      subMap.set(sub.name, sub);
    }

    const activeLocalSubs = new Set<string>();

    // Helper to compose a list of ComposeItemNode (used by both `subcomponent` and `build`)
    const composeContainer = (
      items: ComposeItemNode[],
      containerOptions: OptionsBagNode | undefined,
      parentPolicy: OverlapPolicy,
      parentMode: OverlapMode,
      trackInstances: boolean,
    ): Volume => {
      const stackExpr = getOpt(containerOptions, "stack");
      const stackAxis = stackExpr ? (readSignedAxis(stackExpr, errors) ?? undefined) : undefined;
      const defaultPolicy = readOverlapPolicy(
        getOpt(containerOptions, "overlap"),
        parentPolicy,
        errors,
      );
      const defaultMode = readOverlapMode(
        getOpt(containerOptions, "overlap-mode"),
        parentMode,
        errors,
      );

      const cells = new Map<string, VolumeCell>();
      const boxes: Array<{ label: string; aabb: AABB }> = [];
      const mergedNotes = new Map<number, Note>();
      const mergedLegend = new Map<string, string>();
      const instances: PlacedInstance[] = [];
      let stackCursor = 0;

      const allocateNotes = (srcNotes: Map<number, Note>): Map<number, number> => {
        const remap = new Map<number, number>();
        for (const [localNum, note] of srcNotes) {
          // This document's own notes keep their numbers.
          let assigned = docNotes.get(localNum) === note ? localNum : undefined;
          // Imported ones share a number when identical, and otherwise take a free one.
          if (assigned === undefined) {
            const serialized = JSON.stringify(note);
            for (const [existingNum, existingNote] of mergedNotes) {
              if (JSON.stringify(existingNote) === serialized) {
                assigned = existingNum;
                break;
              }
            }
          }
          if (assigned === undefined) {
            const taken = (n: number) => mergedNotes.has(n) || docNotes.has(n);
            assigned = localNum;
            if (taken(assigned)) for (assigned = 1; taken(assigned); assigned++);
          }
          mergedNotes.set(assigned, note);
          remap.set(localNum, assigned);
        }
        return remap;
      };

      const ids = items.map(() => (trackInstances ? `inst_${++instanceCounter}` : ""));

      for (const [itemIndex, item] of items.entries()) {
        const instId = ids[itemIndex];

        if (item.kind === "slice") {
          const sliceVol = buildSliceVolume(item, instId);
          const itemPolicy = readOverlapPolicy(
            getOpt(item.options, "overlap"),
            defaultPolicy,
            errors,
          );
          const itemMode = readOverlapMode(
            getOpt(item.options, "overlap-mode"),
            defaultMode,
            errors,
          );

          let basePos: Vec = [0, 0, 0];
          const atExpr = getOpt(item.options, "at");
          if (atExpr) {
            basePos = readVec3(atExpr, vars, "at", errors) ?? [0, 0, 0];
          } else if (stackAxis) {
            basePos = placeOnStack(stackAxis, stackCursor, sliceVol.size);
            stackCursor = advanceStack(stackAxis, stackCursor, sliceVol.size);
          }

          const remap = allocateNotes(sliceVol.notes);
          for (const [sym, bid] of sliceVol.legend) mergedLegend.set(sym, bid);
          const placedAabbs = mergeVolumeInto(
            cells,
            boxes,
            sliceVol,
            basePos,
            "slice",
            itemPolicy,
            itemMode,
            true,
            trackInstances ? instId : undefined,
            remap,
            item.span,
            errors,
          );
          if (trackInstances) {
            instances.push({
              id: instId,
              target: "(inline slice)",
              astNode: item,
              bounds: unionAabbs(placedAabbs),
              copyCount: 1,
              resolvedParams: {},
              children: [],
            });
          }
          continue;
        }

        // `insert <target> { ... }`
        const ins: InsertNode = item;
        let targetName: string;
        try {
          const tv = evalExpr(ins.target, { vars });
          if (typeof tv !== "string" || !tv) {
            errors.push({
              message: `Line ${ins.span.line}: insert target must evaluate to a non-empty string.`,
              span: ins.target.span,
            });
            continue;
          }
          targetName = tv;
        } catch (e) {
          if (e instanceof EvalError) errors.push({ message: e.message, span: e.span });
          continue;
        }

        // Resolve optional `params: { ... }` passed to the target schematic
        const childParamOverrides: Record<string, Value> = {};
        const paramsExpr = getOpt(ins.options, "params");
        if (paramsExpr) {
          if (paramsExpr.kind !== "object") {
            errors.push({
              message: 'insert "params" must be an object like params: { delay: 120 }.',
              span: paramsExpr.span,
            });
          } else {
            for (const entry of paramsExpr.entries) {
              try {
                childParamOverrides[entry.key] = evalExpr(entry.value, { vars });
              } catch (e) {
                if (e instanceof EvalError) errors.push({ message: e.message, span: e.span });
              }
            }
          }
        }

        // Resolve target volume (1. local slice, 2. local subcomponent, 3. library schematic, 4. implicit 1x1x1 block)
        const rawTargetVol = resolveTarget(targetName, childParamOverrides, ins.span, instId);
        if (!rawTargetVol) continue;
        const useAlias =
          isRoot && ins.target.kind === "ident" && usePaths.has(ins.target.name)
            ? ins.target.name
            : isRoot
              ? curDoc.uses.find((u) => u.path === targetName)?.alias
              : undefined;
        const targetVol = isRoot
          ? withProvenance(rawTargetVol, { insertSpan: ins.span, useAlias })
          : rawTargetVol;

        // Apply transforms (rotate then flip)
        const rotateDeg = readRotate(getOpt(ins.options, "rotate"), vars, errors);
        const flips = readFlips(getOpt(ins.options, "flip"), errors);
        const transformed = applyTransforms(targetVol, rotateDeg, flips);

        // Expand repeats
        const itemPolicy = readOverlapPolicy(getOpt(ins.options, "overlap"), defaultPolicy, errors);
        const itemMode = readOverlapMode(getOpt(ins.options, "overlap-mode"), defaultMode, errors);

        let repeatPolicy = itemPolicy;
        let repeatMode = itemMode;
        const repOverlapExpr = getOpt(ins.options, "repeat-overlap");
        if (repOverlapExpr) {
          if (repOverlapExpr.kind === "object") {
            const ov = repOverlapExpr.entries.find((e) => e.key === "overlap")?.value;
            const md =
              repOverlapExpr.entries.find((e) => e.key === "mode")?.value ??
              repOverlapExpr.entries.find((e) => e.key === "overlap-mode")?.value;
            repeatPolicy = readOverlapPolicy(ov, itemPolicy, errors);
            repeatMode = readOverlapMode(md, itemMode, errors);
          } else {
            repeatPolicy = readOverlapPolicy(repOverlapExpr, itemPolicy, errors);
          }
        }

        const implicitAxis = stackAxis ?? transformed.implicitAxis;
        const dims = parseRepeatDims(ins.options, implicitAxis, transformed.size, vars, errors);
        const repeatOffsets = expandRepeatOffsets(dims, transformed.size, vars, ins.span, errors);
        if (repeatOffsets.length === 0) continue;
        const total = cells.size + transformed.cells.size * repeatOffsets.length;
        if (total > MAX_BLOCKS) {
          errors.push({
            message: `Line ${ins.span.line}: "${targetName}" would bring this to ${total} blocks, over the limit of ${MAX_BLOCKS}.`,
            span: ins.span,
          });
          continue;
        }

        // Assemble repeated copies into a local repeat volume first (checking `repeat-overlap`).
        const repCells = new Map<string, VolumeCell>();
        const repBoxes: Array<{ label: string; aabb: AABB }> = [];
        const identityNotes = new Map<number, number>();
        for (const n of transformed.notes.keys()) identityNotes.set(n, n);

        repeatOffsets.forEach((off, idx) => {
          mergeVolumeInto(
            repCells,
            repBoxes,
            transformed,
            off,
            targetName,
            repeatPolicy,
            repeatMode,
            idx === repeatOffsets.length - 1,
            undefined,
            identityNotes,
            ins.span,
            errors,
          );
        });

        const repBounds = unionAabbs(repBoxes.map((b) => b.aabb));
        const atExpr = getOpt(ins.options, "at");
        const offsetExpr = getOpt(ins.options, "offset");

        // In spatial placement (`at:` or default), copy 0 stays anchored at `at:` so negative steps
        // (e.g. `repeat: { -z: 5 }` or diagonal `[1, 0, -1]`) expand directly from `at:`.
        // In a `stack:` container without `at:`, normalize the repeat group's min corner so it stacks flush.
        const normalizeRepeat = !atExpr && !!stackAxis;
        const shift: Vec = normalizeRepeat
          ? [-repBounds.min[0], -repBounds.min[1], -repBounds.min[2]]
          : [0, 0, 0];
        const normRepCells = normalizeRepeat ? new Map<string, VolumeCell>() : repCells;
        if (normalizeRepeat) {
          for (const vc of repCells.values()) {
            const p: Vec = [vc.pos[0] + shift[0], vc.pos[1] + shift[1], vc.pos[2] + shift[2]];
            normRepCells.set(keyOf(p[0], p[1], p[2]), { ...vc, pos: p });
          }
        }
        const normRepBoxes = normalizeRepeat
          ? repBoxes.map((b) => ({
              label: b.label,
              aabb: shiftAabb(b.aabb, shift),
            }))
          : repBoxes;
        const repSize: Vec = [
          repBounds.max[0] - repBounds.min[0] + 1,
          repBounds.max[1] - repBounds.min[1] + 1,
          repBounds.max[2] - repBounds.min[2] + 1,
        ];
        const assembledVol: Volume = {
          size: repSize,
          cells: normRepCells,
          boxes: normRepBoxes,
          implicitAxis: transformed.implicitAxis,
          notes: transformed.notes,
          legend: transformed.legend,
          instances: transformed.instances,
        };

        // Compute placement position (`at:` or `stack:` cursor + optional `offset:`)
        let basePos: Vec = [0, 0, 0];
        if (atExpr) {
          basePos = readVec3(atExpr, vars, "at", errors) ?? [0, 0, 0];
        } else if (stackAxis) {
          basePos = placeOnStack(stackAxis, stackCursor, assembledVol.size);
          stackCursor = advanceStack(stackAxis, stackCursor, assembledVol.size);
          if (offsetExpr) {
            const extra = readVec3(offsetExpr, vars, "offset", errors);
            if (extra) {
              basePos = [basePos[0] + extra[0], basePos[1] + extra[1], basePos[2] + extra[2]];
            }
          }
        } else if (offsetExpr) {
          basePos = readVec3(offsetExpr, vars, "offset", errors) ?? [0, 0, 0];
        }

        const remap = allocateNotes(assembledVol.notes);
        for (const [sym, bid] of assembledVol.legend) mergedLegend.set(sym, bid);
        const placedAabbs = mergeVolumeInto(
          cells,
          boxes,
          assembledVol,
          basePos,
          targetName,
          itemPolicy,
          itemMode,
          true,
          trackInstances ? instId : undefined,
          remap,
          ins.span,
          errors,
        );

        if (trackInstances) {
          instances.push({
            id: instId,
            target: targetName,
            astNode: ins,
            bounds: unionAabbs(placedAabbs),
            copyCount: repeatOffsets.length,
            resolvedParams: childParamOverrides,
            children: assembledVol.instances,
          });
        }
      }

      // An item that placed nothing (an error, or a repeat of 0) still gets its instance.
      if (trackInstances) {
        const placed = new Map(instances.map((inst) => [inst.astNode, inst]));
        const all = items.map(
          (item, i): PlacedInstance =>
            placed.get(item) ?? {
              id: ids[i],
              target:
                item.kind === "slice"
                  ? "(inline slice)"
                  : item.target.kind === "string"
                    ? item.target.value
                    : item.target.kind === "ident"
                      ? item.target.name
                      : "(expression)",
              astNode: item,
              bounds: { min: [0, 0, 0], max: [0, 0, 0] },
              copyCount: 0,
              resolvedParams: {},
              children: [],
            },
        );
        instances.splice(0, instances.length, ...all);
      }

      // Normalize container bounds to [0, 0, 0]
      if (boxes.length === 0) {
        return {
          size: [1, 1, 1],
          cells,
          boxes,
          implicitAxis: stackAxis,
          notes: mergedNotes,
          legend: mergedLegend,
          instances,
        };
      }
      const totalBounds = unionAabbs(boxes.map((b) => b.aabb));
      const shift: Vec = [-totalBounds.min[0], -totalBounds.min[1], -totalBounds.min[2]];
      const normCells = new Map<string, VolumeCell>();
      for (const vc of cells.values()) {
        const p: Vec = [vc.pos[0] + shift[0], vc.pos[1] + shift[1], vc.pos[2] + shift[2]];
        normCells.set(keyOf(p[0], p[1], p[2]), { ...vc, pos: p });
      }
      const normBoxes = boxes.map((b) => ({
        label: b.label,
        aabb: shiftAabb(b.aabb, shift),
      }));
      const normInstances = instances.map((inst) => ({
        ...inst,
        bounds: shiftAabb(inst.bounds, shift),
      }));
      const size: Vec = [
        totalBounds.max[0] - totalBounds.min[0] + 1,
        totalBounds.max[1] - totalBounds.min[1] + 1,
        totalBounds.max[2] - totalBounds.min[2] + 1,
      ];
      return {
        size,
        origin: totalBounds.min,
        cells: normCells,
        boxes: normBoxes,
        implicitAxis: stackAxis,
        notes: mergedNotes,
        legend: mergedLegend,
        instances: normInstances,
      };
    };

    const resolveTarget = (
      targetName: string,
      childParamOverrides: Record<string, Value>,
      span: Span,
      instanceId: string,
    ): Volume | null => {
      // 1. Local named slice
      const localSlice = sliceMap.get(targetName);
      if (localSlice) return buildSliceVolume(localSlice, instanceId);

      // 2. Local subcomponent (with cycle check)
      const localSub = subMap.get(targetName);
      if (localSub) {
        if (activeLocalSubs.has(targetName)) {
          errors.push({
            message: `Line ${span.line}: cyclic subcomponent reference "${targetName}".`,
            span,
          });
          return null;
        }
        activeLocalSubs.add(targetName);
        const vol = composeContainer(
          localSub.items,
          localSub.options,
          "error",
          "bounding-box",
          false,
        );
        activeLocalSubs.delete(targetName);
        return isRoot ? withProvenance(vol, { subcomponentName: localSub.name }) : vol;
      }

      // 3. Imported library schematic
      const resolvedPath = usePaths.get(targetName) ?? targetName;
      if (opts.resolveSchematic) {
        const extDoc = opts.resolveSchematic(resolvedPath);
        if (extDoc) {
          if (activeStack.has(resolvedPath)) {
            errors.push({
              message: `Line ${span.line}: cyclic schematic import "${resolvedPath}".`,
              span,
            });
            return null;
          }
          const nextStack = new Set(activeStack);
          nextStack.add(resolvedPath);
          const subRes = composeInternal(
            extDoc,
            childParamOverrides,
            nextStack,
            resolvedPath,
            false,
          );
          return subRes.volume;
        }
      }

      // 4. Implicit 1x1x1 Minecraft block component (e.g. "smooth_stone", "repeater:e2", "copper_bulb[lit=true]")
      const cleanId = targetName.replace(/^minecraft:/, "").split(/[:[]/)[0];
      if (!targetName.includes("/") && isBlock(cleanId)) {
        const cell = parseCellToken(targetName, [], legend, isBlock, isItem, span, errors, true);
        if (!cell) return null;
        const cells = new Map<string, VolumeCell>();
        cells.set(keyOf(0, 0, 0), {
          pos: [0, 0, 0],
          cell,
          primarySlice: true,
          instanceId,
        });
        const usedLegend = new Map<string, string>();
        usedLegend.set(blockToSymbol.get(cell.id) ?? cell.id, cell.id);
        return {
          size: [1, 1, 1],
          cells,
          boxes: [{ label: targetName, aabb: { min: [0, 0, 0], max: [0, 0, 0] } }],
          notes: new Map(),
          legend: usedLegend,
          instances: [],
        };
      }

      errors.push({
        message: `Line ${span.line}: unknown component, slice, or block "${targetName}" (in ${docKey}).`,
        span,
      });
      return null;
    };

    // 6. Entry point: `build:` block, OR implicit single top-level `slice:`
    let finalVol: Volume;
    if (curDoc.build) {
      finalVol = composeContainer(
        curDoc.build.items,
        curDoc.build.options,
        "error",
        "bounding-box",
        isRoot,
      );
    } else if (curDoc.slices.length === 1) {
      const rootInstId = isRoot ? `inst_${++instanceCounter}` : "";
      finalVol = buildSliceVolume(curDoc.slices[0], rootInstId);
      if (isRoot) {
        finalVol.instances = [
          {
            id: rootInstId,
            target: curDoc.slices[0].name ?? "(slice)",
            astNode: curDoc.slices[0],
            bounds: finalVol.boxes[0].aabb,
            copyCount: 1,
            resolvedParams: {},
            children: [],
          },
        ];
      }
    } else if (curDoc.slices.length === 0) {
      errors.push({ message: "Schematic has no slice: or build: block." });
      finalVol = {
        size: [1, 1, 1],
        cells: new Map(),
        boxes: [],
        notes: new Map(),
        legend: new Map(),
        instances: [],
      };
    } else {
      errors.push({
        message: "Multiple slices are defined without a build: block to compose them.",
      });
      finalVol = buildSliceVolume(curDoc.slices[0], "");
    }

    // Preserve declared legend entries in declaration order, then append any implicit/imported entries.
    const fullLegend = new Map<string, string>(legend);
    for (const [sym, bid] of finalVol.legend) {
      if (![...fullLegend.values()].includes(bid)) {
        fullLegend.set(sym, bid);
      }
    }
    finalVol.legend = fullLegend;

    return { volume: finalVol, resolvedParams, derived };
  };

  const rootRes = composeInternal(
    doc,
    opts.paramOverrides ?? {},
    new Set(["<root>"]),
    doc.title ?? "<root>",
    true,
  );

  const placedCells: PlacedCell[] = [...rootRes.volume.cells.values()].map((vc) => ({
    pos: vc.pos,
    cell: vc.cell,
    primarySlice: vc.primarySlice,
    instanceId: vc.instanceId,
    provenance: vc.provenance,
  }));

  return {
    size: rootRes.volume.size,
    origin: rootRes.volume.origin ?? [0, 0, 0],
    cells: placedCells,
    instances: rootRes.volume.instances,
    params: rootRes.resolvedParams,
    derived: rootRes.derived,
    legend: rootRes.volume.legend,
    notes: rootRes.volume.notes,
    errors,
    warnings,
  };
}

function placeOnStack(axis: SignedAxis, cursor: number, size: Vec): Vec {
  switch (axis) {
    case "x":
      return [cursor, 0, 0];
    case "-x":
      return [cursor - size[0] + 1, 0, 0];
    case "y":
      return [0, cursor, 0];
    case "-y":
      return [0, cursor - size[1] + 1, 0];
    case "z":
      return [0, 0, cursor];
    case "-z":
      return [0, 0, cursor - size[2] + 1];
  }
}

function advanceStack(axis: SignedAxis, cursor: number, size: Vec): number {
  switch (axis) {
    case "x":
      return cursor + size[0];
    case "-x":
      return cursor - size[0];
    case "y":
      return cursor + size[1];
    case "-y":
      return cursor - size[1];
    case "z":
      return cursor + size[2];
    case "-z":
      return cursor - size[2];
  }
}
