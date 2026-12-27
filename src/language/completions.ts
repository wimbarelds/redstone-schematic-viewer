// Context-aware autocomplete engine for v2 text schematics.
import { ATTRIBUTES, LAYOUTS, type Attribute } from "./tags";
import { CARTS, RAILS } from "../minecraft/models/carts";
import { FRAMES } from "../minecraft/models/frames";
import { MOBS } from "../minecraft/models/mobs";
import { kindOf, LIQUIDS } from "./cell";
import type { BlockstateSchema } from "../minecraft/resources";
import {
  hasBlocks,
  importedPart,
  type DocumentNode,
  type DocumentPart,
  type LegendEntryNode,
  type ShapeNode,
  type SubcomponentNode,
} from "./ast";
import { getBlockPropertyGroups, readCellProperties, type BlockPropertyGroups } from "./cell-props";
import { isReadyMade, READY_MADE, SHAPE_PARAMS } from "./outlines";
import { BLOCK_ALIASES } from "./parser";

export type CompletionKind =
  | "keyword"
  | "block"
  | "symbol"
  | "state"
  | "property"
  | "value"
  | "component"
  | "variable"
  | "function"
  | "item";

export interface CompletionItem {
  label: string;
  insertText: string;
  /** Optional cursor offset relative to start of `insertText` after insertion. */
  cursorOffset?: number;
  detail?: string;
  /** What can be written there, as code. Words in capitals stand for a value to fill in. */
  syntax?: string;
  kind: CompletionKind;
}

export interface CompletionResult {
  replaceStart: number;
  replaceEnd: number;
  items: CompletionItem[];
}

export interface CompletionContext {
  doc?: DocumentNode;
  blockIds: () => string[];
  itemIds: () => string[];
  blockProps: (blockId: string) => Map<string, string[]>;
  blockSchema?: (blockId: string) => BlockstateSchema;
  libraryEntries: () => Array<{ path: string; name: string; tier: string; variant?: string }>;
  /** The tags or attribute values in use, the most common first. */
  libraryLabels?: (name: "tags" | Attribute) => string[];
  resolveLibraryParams?: (path: string) => string[];
  /** The subcomponents, named slices and shapes of a library schematic. */
  resolveLibraryParts?: (path: string) => DocumentPart[];
  /** True when user explicitly invoked completion (Ctrl+Space). */
  explicit?: boolean;
}

export interface SliceSegmentCompletion {
  tokenStart: number;
  tokenEnd: number;
  rawToken: string;
  /** True when this segment is the `+rider` part (e.g. `If:e` in `Cm:w+If:e`). */
  isRider: boolean;
  /** Matching legend symbols shown when typing a symbol prefix (empty if unambiguous). */
  symbols: Array<{ symbol: string; blockId: string; isExact: boolean }>;
  /** Exact-matched block info and grouped properties (when the typed symbol resolves to a block). */
  block?: {
    symbol: string;
    blockId: string;
    schema: BlockstateSchema;
    groups: BlockPropertyGroups;
    activeValues: Record<string, string>;
    autoExpandMore: boolean;
  };
}

export interface SliceCellCompletion {
  /** Active segment matching the caret's side of `+`. */
  active: SliceSegmentCompletion;
  /** Companion segment (base or `+rider`) when a `+` rider is already present in the cell. */
  companion?: SliceSegmentCompletion;
}

const TOP_LEVEL_ITEMS: CompletionItem[] = [
  { label: "tier:", insertText: "tier: ", syntax: "component | build", kind: "keyword" },
  { label: "variant:", insertText: "variant: ", detail: "variant label", kind: "keyword" },
  { label: "tags:", insertText: "tags: ", detail: "any words to find it by", kind: "keyword" },
  { label: "category:", insertText: "category: ", detail: "what it is for", kind: "keyword" },
  { label: "layout:", insertText: "layout: ", syntax: LAYOUTS.join(" | "), kind: "keyword" },
  { label: "author:", insertText: "author: ", detail: "who designed it", kind: "keyword" },
  {
    label: "description:",
    insertText: "description:\n  ",
    detail: "what it does, how to build it",
    kind: "keyword",
  },
  {
    label: "imports:",
    insertText: "imports:\n  ",
    detail: "import library schematics",
    kind: "keyword",
  },
  {
    label: "params:",
    insertText: "params:\n  ",
    detail: "interactive parameters",
    kind: "keyword",
  },
  {
    label: "derived:",
    insertText: "derived:\n  ",
    detail: "computed pipe expressions",
    kind: "keyword",
  },
  { label: "legend:", insertText: "legend:\n  ", detail: "symbol = block_id map", kind: "keyword" },
  {
    label: "slice",
    insertText: 'slice "" { plane: xy }:\n  | ',
    cursorOffset: 7,
    detail: "define 2D/stacked slice",
    kind: "keyword",
  },
  {
    label: "shape",
    insertText:
      'shape "" { plane: xz }:\n  draw "circle" { params: { width: 9 }, block: smooth_stone }',
    cursorOffset: 7,
    detail: "draw a circle, octagon or other shape",
    kind: "keyword",
  },
  {
    label: "subcomponent",
    insertText: 'subcomponent "" { stack: z }:\n  ',
    cursorOffset: 14,
    detail: "reusable local assembly",
    kind: "keyword",
  },
  { label: "build:", insertText: "build:\n  ", detail: "root 3D composition", kind: "keyword" },
  {
    label: "notes:",
    insertText: "notes:\n  1 = ",
    detail: "block annotations & inventories",
    kind: "keyword",
  },
];

const BUILTIN_PIPE_FNS: CompletionItem[] = [
  { label: "round", insertText: "round", detail: "round to nearest integer", kind: "function" },
  { label: "floor", insertText: "floor", detail: "round down", kind: "function" },
  { label: "ceil", insertText: "ceil", detail: "round up", kind: "function" },
  { label: "abs", insertText: "abs", detail: "absolute value", kind: "function" },
  {
    label: "min",
    insertText: "min()",
    cursorOffset: 4,
    syntax: "min(A, B)",
    detail: "the smallest",
    kind: "function",
  },
  {
    label: "max",
    insertText: "max()",
    cursorOffset: 4,
    syntax: "max(A, B)",
    detail: "the largest",
    kind: "function",
  },
  {
    label: "clamp",
    insertText: "clamp(1, 320)",
    cursorOffset: 6,
    syntax: "clamp(VALUE, MIN, MAX)",
    detail: "keeps it between the two",
    kind: "function",
  },
  {
    label: "mod",
    insertText: "mod()",
    cursorOffset: 4,
    syntax: "mod(A, B)",
    detail: "what is left after dividing",
    kind: "function",
  },
  {
    label: "pow",
    insertText: "pow()",
    cursorOffset: 4,
    syntax: "pow(A, B)",
    detail: "A to the power of B",
    kind: "function",
  },
  { label: "sqrt", insertText: "sqrt", detail: "square root", kind: "function" },
  { label: "odd", insertText: "odd", detail: "true if integer is odd", kind: "function" },
  { label: "even", insertText: "even", detail: "true if integer is even", kind: "function" },
  {
    label: "if",
    insertText: "if(, , )",
    cursorOffset: 3,
    syntax: "if(CONDITION, THEN, ELSE)",
    detail: "one or the other",
    kind: "function",
  },
  {
    label: "stack",
    insertText: 'stack("", 1)',
    cursorOffset: 7,
    syntax: "stack(ITEM, COUNT)",
    detail: "as full stacks of an item",
    kind: "function",
  },
  {
    label: "pad",
    insertText: "pad(5)",
    cursorOffset: 4,
    syntax: "pad(LIST, LENGTH)",
    detail: "fills up with empty slots",
    kind: "function",
  },
];

/** The names that an `insert` can always use, and what they stand for. */
const BUILTIN_VARS: Record<string, string> = {
  "size-x": "how wide the part is, along x",
  "size-y": "how high the part is, along y",
  "size-z": "how deep the part is, along z",
  "repeat-index": "which copy this is, from 0",
  "repeat-index-x": "which copy this is along x, from 0",
  "repeat-index-y": "which copy this is along y, from 0",
  "repeat-index-z": "which copy this is along z, from 0",
};

const INSERT_OPTION_KEYS: CompletionItem[] = [
  {
    label: "at",
    insertText: "at: [0, 0, 0]",
    cursorOffset: 5,
    syntax: "[X, Y, Z]",
    detail: "position",
    kind: "property",
  },
  {
    label: "offset",
    insertText: "offset: [0, 0, 0]",
    cursorOffset: 9,
    syntax: "[X, Y, Z]",
    detail: "moves it from its place in a stack",
    kind: "property",
  },
  {
    label: "rotate",
    insertText: "rotate: ",
    syntax: "90cw | 90ccw | 180 | 270",
    detail: "turns it, seen from above",
    kind: "property",
  },
  {
    label: "flip",
    insertText: "flip: ",
    syntax: "x | z | [x, z]",
    detail: "mirrors it",
    kind: "property",
  },
  {
    label: "repeat",
    insertText: "repeat: ",
    syntax: "N | { x: N } | [{ count: N, step: [X, Y, Z] }]",
    detail: "how many copies",
    kind: "property",
  },
  {
    label: "repeat-step",
    insertText: "repeat-step: ",
    syntax: "N | { x: N }",
    detail: "from one copy to the next",
    kind: "property",
  },
  {
    label: "repeat-gap",
    insertText: "repeat-gap: ",
    syntax: "N | { x: N }",
    detail: "empty blocks between copies",
    kind: "property",
  },
  {
    label: "repeat-overlap",
    insertText: "repeat-overlap: ",
    syntax: "error | replace | keep",
    detail: "when copies are in the same place",
    kind: "property",
  },
  {
    label: "overlap",
    insertText: "overlap: ",
    syntax: "error | replace | keep",
    detail: "when blocks are in the same place",
    kind: "property",
  },
  {
    label: "overlap-mode",
    insertText: "overlap-mode: ",
    syntax: "bounding-box | non-air",
    detail: "what counts as overlap",
    kind: "property",
  },
  {
    label: "params",
    insertText: "params: {  }",
    cursorOffset: 10,
    syntax: "{ NAME: VALUE }",
    detail: "values for its params",
    kind: "property",
  },
  {
    label: "interactive",
    insertText: "interactive: false",
    syntax: "true | false",
    detail: "whether you can point at it",
    kind: "property",
  },
];

const SLICE_OPTION_KEYS: CompletionItem[] = [
  {
    label: "plane",
    insertText: "plane: ",
    syntax: "xy | xz | zy",
    detail: "the way that it lies",
    kind: "property",
  },
  {
    label: "at",
    insertText: "at: [0, 0, 0]",
    cursorOffset: 5,
    syntax: "[X, Y, Z]",
    detail: "position",
    kind: "property",
  },
  {
    label: "overlap",
    insertText: "overlap: ",
    syntax: "error | replace | keep",
    detail: "when blocks are in the same place",
    kind: "property",
  },
  {
    label: "overlap-mode",
    insertText: "overlap-mode: ",
    syntax: "bounding-box | non-air",
    detail: "what counts as overlap",
    kind: "property",
  },
  {
    label: "interactive",
    insertText: "interactive: false",
    syntax: "true | false",
    detail: "whether you can point at it",
    kind: "property",
  },
];

const CONTAINER_OPTION_KEYS: CompletionItem[] = [
  {
    label: "stack",
    insertText: "stack: ",
    syntax: "x | -x | y | -y | z | -z",
    detail: "puts its parts one after another",
    kind: "property",
  },
  {
    label: "overlap",
    insertText: "overlap: ",
    syntax: "error | replace | keep",
    detail: "when blocks are in the same place",
    kind: "property",
  },
  {
    label: "overlap-mode",
    insertText: "overlap-mode: ",
    syntax: "bounding-box | non-air",
    detail: "what counts as overlap",
    kind: "property",
  },
];

const DIAGONALS: CompletionItem = {
  label: "diagonals",
  insertText: "diagonals: joined",
  syntax: "open | joined",
  detail: "whether blocks of the border may touch at only a corner",
  kind: "property",
};
const STEP_AT: CompletionItem = {
  label: "at",
  insertText: "at: [0, 0]",
  cursorOffset: 5,
  syntax: "[X, Y]",
  detail: "place in the shape, instead of its middle",
  kind: "property",
};
const STEP_PARAMS: CompletionItem = {
  label: "params",
  insertText: "params: {  }",
  cursorOffset: 10,
  syntax: "{ NAME: VALUE }",
  detail: "values for its params",
  kind: "property",
};

const DRAW_OPTION_KEYS: CompletionItem[] = [
  STEP_PARAMS,
  {
    label: "block",
    insertText: "block: ",
    syntax: "BLOCK",
    detail: "what all of it is made of",
    kind: "property",
  },
  { label: "fill", insertText: "fill: ", syntax: "BLOCK", detail: "the inside", kind: "property" },
  {
    label: "border",
    insertText: "border: ",
    syntax: "BLOCK",
    detail: "the edge",
    kind: "property",
  },
  DIAGONALS,
  STEP_AT,
];

const PUNCH_OPTION_KEYS: CompletionItem[] = [
  STEP_PARAMS,
  {
    label: "border",
    insertText: "border: ",
    syntax: "BLOCK",
    detail: "goes around the hole",
    kind: "property",
  },
  DIAGONALS,
  STEP_AT,
];

const POLYGON: CompletionItem = {
  label: "polygon",
  insertText: "polygon [[0, 0], [8, 0], [4, 6]]",
  cursorOffset: 9,
  syntax: "polygon [[X, Y], [X, Y], [X, Y]]",
  detail: "through these points, and back to the first",
  kind: "keyword",
};

const SHAPE_STATEMENTS: CompletionItem[] = [
  {
    label: "draw",
    insertText: 'draw ""',
    cursorOffset: 6,
    detail: "add a shape, over what is above it",
    kind: "keyword",
  },
  {
    label: "punch",
    insertText: 'punch ""',
    cursorOffset: 7,
    detail: "cut a shape out of what is above it",
    kind: "keyword",
  },
  { label: "params:", insertText: "params:", detail: "shape parameters", kind: "keyword" },
  {
    label: "derived:",
    insertText: "derived:",
    detail: "shape derived values",
    kind: "keyword",
  },
];

const PARAM_OPTION_KEYS: CompletionItem[] = [
  { label: "min", insertText: "min: ", syntax: "N", detail: "the lowest value", kind: "property" },
  { label: "max", insertText: "max: ", syntax: "N", detail: "the highest value", kind: "property" },
  {
    label: "step",
    insertText: "step: ",
    syntax: "N",
    detail: "how far the control goes at a time",
    kind: "property",
  },
  {
    label: "options",
    insertText: "options: []",
    cursorOffset: 10,
    syntax: "[A, B]",
    detail: "the values to choose from",
    kind: "property",
  },
];

const OPTION_VALUES: Record<string, CompletionItem[]> = {
  interactive: [
    {
      label: "false",
      insertText: "false",
      detail: "point at what is behind it",
      kind: "value",
    },
    { label: "true", insertText: "true", detail: "point at its blocks (default)", kind: "value" },
  ],
  plane: [
    { label: "xy", insertText: "xy", detail: "side view (stacks +z)", kind: "value" },
    { label: "xz", insertText: "xz", detail: "top view (stacks +y)", kind: "value" },
    { label: "zy", insertText: "zy", detail: "depth side view (stacks +x)", kind: "value" },
  ],
  stack: [
    { label: "x", insertText: "x", detail: "+X (east)", kind: "value" },
    { label: "-x", insertText: "-x", detail: "-X (west)", kind: "value" },
    { label: "y", insertText: "y", detail: "+Y (up)", kind: "value" },
    { label: "-y", insertText: "-y", detail: "-Y (down)", kind: "value" },
    { label: "z", insertText: "z", detail: "+Z (south)", kind: "value" },
    { label: "-z", insertText: "-z", detail: "-Z (north)", kind: "value" },
  ],
  axis: [
    { label: "x", insertText: "x", kind: "value" },
    { label: "-x", insertText: "-x", kind: "value" },
    { label: "y", insertText: "y", kind: "value" },
    { label: "-y", insertText: "-y", kind: "value" },
    { label: "z", insertText: "z", kind: "value" },
    { label: "-z", insertText: "-z", kind: "value" },
  ],
  rotate: [
    { label: "90cw", insertText: "90cw", detail: "90° clockwise", kind: "value" },
    { label: "90ccw", insertText: "90ccw", detail: "90° counter-clockwise", kind: "value" },
    { label: "180", insertText: "180", detail: "180° turn", kind: "value" },
    { label: "270", insertText: "270", detail: "270° clockwise", kind: "value" },
    { label: "0", insertText: "0", detail: "no rotation", kind: "value" },
  ],
  flip: [
    { label: "x", insertText: "x", detail: "mirror east/west", kind: "value" },
    { label: "z", insertText: "z", detail: "mirror north/south", kind: "value" },
    { label: "[x, z]", insertText: "[x, z]", detail: "mirror both axes", kind: "value" },
  ],
  overlap: [
    { label: "error", insertText: "error", detail: "fail on collision (default)", kind: "value" },
    { label: "replace", insertText: "replace", detail: "overwrite existing blocks", kind: "value" },
    { label: "keep", insertText: "keep", detail: "keep existing blocks", kind: "value" },
  ],
  "repeat-overlap": [
    { label: "error", insertText: "error", detail: "fail on self-overlap", kind: "value" },
    { label: "replace", insertText: "replace", detail: "later copy overwrites", kind: "value" },
    { label: "keep", insertText: "keep", detail: "earlier copy wins", kind: "value" },
  ],
  diagonals: [
    { label: "open", insertText: "open", detail: "may touch at a corner (default)", kind: "value" },
    {
      label: "joined",
      insertText: "joined",
      detail: "touch side by side, for fences and walls",
      kind: "value",
    },
  ],
  "overlap-mode": [
    {
      label: "bounding-box",
      insertText: "bounding-box",
      detail: "check full AABB (default)",
      kind: "value",
    },
    {
      label: "non-air",
      insertText: "non-air",
      detail: "only check solid/placed blocks",
      kind: "value",
    },
  ],
};

const OPTION_KEYS = {
  insert: INSERT_OPTION_KEYS,
  slice: SLICE_OPTION_KEYS,
  container: CONTAINER_OPTION_KEYS,
  param: PARAM_OPTION_KEYS,
  draw: DRAW_OPTION_KEYS,
  punch: PUNCH_OPTION_KEYS,
};
export type OptionsOf = keyof typeof OPTION_KEYS;

const itemOf = (items: CompletionItem[] = [], label: string) =>
  items.find((item) => item.label === label);

/** What the names mean that are part of the language, for a tooltip. */
export const describeOption = (of: OptionsOf, key: string) => itemOf(OPTION_KEYS[of], key);
export const describeOptionValue = (key: string, value: string) =>
  itemOf(OPTION_VALUES[key], value);
export const describeFunction = (name: string) => itemOf(BUILTIN_PIPE_FNS, name);
export const describeShape = (name: string) => {
  if (name === POLYGON.label) return POLYGON;
  if (!isReadyMade(name)) return undefined;
  const { detail, params } = READY_MADE[name]!;
  return { detail, syntax: `params: { ${params.map((param) => `${param}: N`).join(", ")} }` };
};
export const describeShapeParam = (name: string) =>
  SHAPE_PARAMS[name as keyof typeof SHAPE_PARAMS] as { detail: string } | undefined;
export const describeBuiltinVar = (name: string) =>
  Object.hasOwn(BUILTIN_VARS, name) ? { detail: BUILTIN_VARS[name] } : undefined;

type SectionKind =
  | "top"
  | "description"
  | "imports"
  | "params"
  | "derived"
  | "legend"
  | "slice"
  | "shape"
  | "subcomponent"
  | "build"
  | "notes";

function detectSectionAt(
  source: string,
  offset: number,
): {
  section: SectionKind;
  lineStart: number;
  /** Is it in a subcomponent, or a shape with a name? */
  inSubcomponent: boolean;
  subcomponentName?: string;
  /** Is it in something without a name, inside a build or a subcomponent? */
  inline: boolean;
} {
  const lineStart = source.lastIndexOf("\n", Math.max(0, offset - 1)) + 1;
  let section: SectionKind = "top";
  let subcomponentName: string | undefined;
  const nested: Array<{ section: SectionKind; indent: number }> = [];

  let pos = 0;
  while (pos < lineStart) {
    const nl = source.indexOf("\n", pos);
    const end = nl === -1 ? source.length : nl;
    const raw = source.slice(pos, end).replace(/\r$/, "");
    const indent = raw.length - raw.trimStart().length;
    const trimmed = raw.trim();

    if (trimmed && !trimmed.startsWith("#")) {
      while (nested.length && indent <= nested.at(-1)!.indent) nested.pop();
      const within = nested.at(-1)?.section ?? section;
      if (indent === 0) {
        const m = trimmed.match(/^([a-z][a-z0-9-]*)/i);
        const kw = m?.[1]?.toLowerCase() ?? "";
        subcomponentName = undefined;
        if (kw === "description" && trimmed.includes(":")) section = "description";
        else if (kw === "imports" && trimmed.endsWith(":")) section = "imports";
        else if (kw === "params" && trimmed.endsWith(":")) section = "params";
        else if (kw === "derived" && trimmed.endsWith(":")) section = "derived";
        else if (kw === "legend" && trimmed.endsWith(":")) section = "legend";
        else if (kw === "notes" && trimmed.endsWith(":")) section = "notes";
        else if (kw === "slice") section = "slice";
        else if (kw === "subcomponent" || kw === "shape") {
          section = kw;
          const nameMatch = trimmed.match(/^\w+\s+"([^"]+)"/);
          subcomponentName = nameMatch?.[1];
        } else if (kw === "build") section = "build";
        else if (["tier", "variant", "tags", ...ATTRIBUTES].includes(kw)) {
          section = "top";
        }
      } else if (within === "subcomponent" || within === "shape" || within === "build") {
        const own = trimmed.match(/^(params|derived|legend)\s*:$/i)?.[1]?.toLowerCase();
        const drawn = trimmed.match(/^(slice|shape)(?=\s|\{|:).*:$/i)?.[1]?.toLowerCase();
        if (own && within !== "build") nested.push({ section: own as SectionKind, indent });
        else if (drawn && within !== "shape")
          nested.push({ section: drawn as SectionKind, indent });
      }
    }
    pos = nl === -1 ? source.length : nl + 1;
  }

  // The line itself can drop out of a nested section
  const curRaw = source.slice(lineStart, offset);
  const curIndent = curRaw.length - curRaw.trimStart().length;
  while (nested.length && curIndent <= nested.at(-1)!.indent) nested.pop();
  return {
    section: nested.at(-1)?.section ?? section,
    lineStart,
    inSubcomponent: section === "subcomponent" || section === "shape",
    subcomponentName,
    inline: nested.length > 0,
  };
}

/**
 * Where the innermost `{` is that is still open at the end of some text, or -1. It is `direct` if no list or call
 * is open in it.
 */
function openBraceIn(text: string): { at: number; direct: boolean } {
  const open: number[] = [];
  let quote = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "{" || ch === "[" || ch === "(") open.push(i);
    else if (ch === "}" || ch === "]" || ch === ")") open.pop();
  }
  const at = open.findLast((i) => text[i] === "{") ?? -1;
  return { at, direct: at >= 0 && at === open.at(-1) };
}

/** What has names of its own: a subcomponent, or a shape. */
type ActiveScope = SubcomponentNode | (ShapeNode & { legend?: undefined; slices?: undefined });

function findActiveSubcomponent(
  doc: DocumentNode | undefined,
  name: string | undefined,
): ActiveScope | undefined {
  if (!doc || !name) return undefined;
  return [...doc.subcomponents, ...doc.shapes].find((s) => s.name === name);
}

/** Resolve best-effort block ID for a legend entry (static or simple param default). */
function resolveLegendBlockId(
  entry: LegendEntryNode,
  sub: ActiveScope | undefined,
  doc: DocumentNode | undefined,
): string {
  if (entry.blockId) return entry.blockId;
  if (entry.expr?.kind === "ident") {
    const name = entry.expr.name;
    const param =
      sub?.params?.find((p) => p.name === name) ?? doc?.params.find((p) => p.name === name);
    if (param?.defaultValue.kind === "ident") return param.defaultValue.name;
    if (param?.defaultValue.kind === "string") return param.defaultValue.value;
  }
  return "";
}

function getScopedLegend(
  doc: DocumentNode | undefined,
  sub: ActiveScope | undefined,
): Array<{ symbol: string; blockId: string; detail: string }> {
  const map = new Map<string, { symbol: string; blockId: string; detail: string }>();
  for (const l of doc?.legend ?? []) {
    const bid = resolveLegendBlockId(l, undefined, doc);
    map.set(l.symbol, { symbol: l.symbol, blockId: bid, detail: bid || "computed block" });
  }
  for (const l of sub?.legend ?? []) {
    const bid = resolveLegendBlockId(l, sub, doc);
    map.set(l.symbol, { symbol: l.symbol, blockId: bid, detail: bid || "local computed block" });
  }
  return [...map.values()];
}

const SCOPE_QUALIFIER_ITEMS: CompletionItem[] = [
  { label: "inner.", insertText: "inner.", detail: "current subcomponent scope", kind: "keyword" },
  { label: "outer.", insertText: "outer.", detail: "enclosing document scope", kind: "keyword" },
  { label: "global.", insertText: "global.", detail: "Minecraft block IDs", kind: "keyword" },
];

function completeScopedQualifier(
  lineBefore: string,
  offset: number,
  ctx: CompletionContext,
  sub: ActiveScope | undefined,
): CompletionResult | null {
  const m = lineBefore.match(/(?:^|[^a-z0-9_-])(inner|outer|global)\.([a-z0-9_-]*)$/i);
  if (!m) return null;
  const scope = m[1]!.toLowerCase();
  const q = m[2]!;
  const pool: CompletionItem[] = [];
  if (scope === "inner") {
    for (const p of sub?.params ?? []) {
      pool.push({ label: p.name, insertText: p.name, detail: "inner param", kind: "variable" });
    }
    for (const d of sub?.derived ?? []) {
      pool.push({ label: d.name, insertText: d.name, detail: "inner derived", kind: "variable" });
    }
  } else if (scope === "outer") {
    for (const p of ctx.doc?.params ?? []) {
      pool.push({ label: p.name, insertText: p.name, detail: "outer param", kind: "variable" });
    }
    for (const d of ctx.doc?.derived ?? []) {
      pool.push({ label: d.name, insertText: d.name, detail: "outer derived", kind: "variable" });
    }
  } else {
    for (const id of ctx.blockIds()) {
      pool.push({ label: id, insertText: id, detail: "global block", kind: "block" });
    }
  }
  const items = rankAndFilter(pool, q);
  return items.length ? { replaceStart: offset - q.length, replaceEnd: offset, items } : null;
}

function collectScopeVarItems(
  doc: DocumentNode | undefined,
  sub: ActiveScope | undefined,
  includeBuiltins: boolean,
): CompletionItem[] {
  const seen = new Set<string>();
  const out: CompletionItem[] = [];
  const push = (label: string, detail: string) => {
    if (seen.has(label)) return;
    seen.add(label);
    out.push({ label, insertText: label, detail, kind: "variable" });
  };
  for (const p of sub?.params ?? []) push(p.name, `${sub!.kind} param`);
  for (const d of sub?.derived ?? []) push(d.name, `${sub!.kind} derived`);
  for (const p of doc?.params ?? []) push(p.name, "param");
  for (const d of doc?.derived ?? []) push(d.name, "derived");
  if (includeBuiltins) {
    for (const builtin of Object.keys(BUILTIN_VARS)) push(builtin, "built-in");
  }
  return out;
}

/** The parts of the imports that fit somewhere, such as `fan.inner-loop`. */
const importedParts = (
  ctx: CompletionContext,
  write: (name: string) => string,
  fits: (part: DocumentPart) => boolean,
): CompletionItem[] =>
  (ctx.doc?.imports ?? []).flatMap(({ alias, path }) =>
    (ctx.resolveLibraryParts?.(path) ?? []).filter(fits).map(({ name, kind }) => ({
      label: `${alias}.${name}`,
      insertText: write(`${alias}.${name}`),
      detail: `${kind} of ${path}`,
      kind: "component" as const,
    })),
  );

/** The imports that an `insert` can name, and their parts. */
const importItems = (ctx: CompletionContext, write: (name: string) => string): CompletionItem[] => [
  ...(ctx.doc?.imports ?? []).map(({ alias, path }) => ({
    label: alias,
    insertText: write(alias),
    detail: `import ${path}`,
    kind: "variable" as const,
  })),
  ...importedParts(ctx, write, ({ outline }) => !outline),
];

/** The shapes that `draw` and `punch` can name: in a shape itself, those that come before it. */
function shapeItems(
  ctx: CompletionContext,
  within: string | undefined,
  write: (name: string) => string,
): CompletionItem[] {
  const names = (ctx.doc?.shapes ?? []).flatMap(({ name }) => (name ? [name] : []));
  const own = within && names.includes(within) ? names.slice(0, names.indexOf(within)) : names;
  const item = (label: string, detail: string): CompletionItem => ({
    label,
    insertText: write(label),
    detail,
    kind: "component",
  });
  return [
    ...own.map((name) => item(name, "local shape")),
    ...Object.entries(READY_MADE)
      .filter(([name]) => !own.includes(name))
      .map(([name, { detail }]) => item(name, detail)),
    ...importedParts(ctx, write, ({ kind }) => kind === "shape"),
  ];
}

function rankAndFilter(items: CompletionItem[], prefix: string, limit = 30): CompletionItem[] {
  const q = prefix.toLowerCase();
  if (!q) return items.slice(0, limit);
  const same: CompletionItem[] = [];
  const starts: CompletionItem[] = [];
  const contains: CompletionItem[] = [];
  for (const item of items) {
    const hay = item.label.toLowerCase();
    const detail = `${item.syntax ?? ""} ${item.detail ?? ""}`.toLowerCase();
    if (hay === q) same.push(item);
    else if (hay.startsWith(q)) starts.push(item);
    else if (hay.includes(q) || detail.includes(q)) contains.push(item);
  }
  return [...same, ...starts, ...contains].slice(0, limit);
}

function stateSuggestionsForBlock(blockId: string): CompletionItem[] {
  const kind = kindOf(blockId);
  const out: CompletionItem[] = [];
  const dirNames: Record<string, string> = {
    n: "north",
    e: "east",
    s: "south",
    w: "west",
    u: "up",
    d: "down",
  };
  if (kind?.dirs) {
    for (const d of kind.dirs) {
      out.push({ label: d, insertText: d, detail: `facing ${dirNames[d]}`, kind: "state" });
    }
  }
  if (LIQUIDS.has(blockId)) {
    for (let level = 0; level <= 8; level++) {
      const detail = level === 0 ? "source" : level === 8 ? "falling" : `flowed ${level} far`;
      out.push({ label: String(level), insertText: String(level), detail, kind: "state" });
    }
  } else if (blockId === "repeater") {
    for (const d of ["e", "w", "n", "s"]) {
      for (const t of ["1", "2", "3", "4"]) {
        out.push({
          label: `${d}${t}`,
          insertText: `${d}${t}`,
          detail: `${dirNames[d]}, ${t} tick`,
          kind: "state",
        });
      }
      for (const [mark, name] of [
        ["*", "powered"],
        ["=", "locked"],
      ]) {
        const label = `${d}${mark}`;
        out.push({ label, insertText: label, detail: `${dirNames[d]}, ${name}`, kind: "state" });
      }
    }
  } else if (blockId === "crafter") {
    for (const front of ["u", "d"])
      for (const top of ["n", "e", "s", "w"]) {
        const detail = `facing ${dirNames[front]}, top to the ${dirNames[top]}`;
        out.push({ label: front + top, insertText: front + top, detail, kind: "state" });
      }
    out.push({ label: "*", insertText: "*", detail: "triggered", kind: "state" });
  } else if (blockId === "comparator") {
    for (const d of ["e", "w", "n", "s"]) {
      out.push({
        label: `${d}-`,
        insertText: `${d}-`,
        detail: `${dirNames[d]}, subtract`,
        kind: "state",
      });
      out.push({
        label: `${d}=`,
        insertText: `${d}=`,
        detail: `${dirNames[d]}, compare`,
        kind: "state",
      });
      out.push({
        label: `${d}*`,
        insertText: `${d}*`,
        detail: `${dirNames[d]}, compare, powered`,
        kind: "state",
      });
      out.push({
        label: `${d}-*`,
        insertText: `${d}-*`,
        detail: `${dirNames[d]}, subtract, powered`,
        kind: "state",
      });
    }
  } else if (blockId === "redstone_torch") {
    out.push({ label: "u-", insertText: "u-", detail: "standing, unlit", kind: "state" });
    for (const d of ["e", "w", "n", "s"]) {
      out.push({
        label: `${d}-`,
        insertText: `${d}-`,
        detail: `wall ${dirNames[d]}, unlit`,
        kind: "state",
      });
    }
  } else if (blockId.endsWith("copper_bulb")) {
    out.push({ label: "*", insertText: "*", detail: "lit", kind: "state" });
  } else if (blockId === "note_block") {
    out.push({ label: "*", insertText: "*", detail: "powered", kind: "state" });
  } else if (blockId === "redstone_wire") {
    out.push({ label: "*", insertText: "*", detail: "powered (15)", kind: "state" });
    out.push({ label: "*1", insertText: "*1", detail: "power level 1", kind: "state" });
  } else if (
    blockId === "piston" ||
    blockId === "sticky_piston" ||
    blockId === "dropper" ||
    blockId === "dispenser" ||
    blockId === "lever" ||
    blockId.endsWith("_button")
  ) {
    out.push({ label: "*", insertText: "*", detail: "powered / triggered", kind: "state" });
  } else if (blockId.endsWith("_trapdoor")) {
    out.push({ label: "e*", insertText: "e*", detail: "east, open", kind: "state" });
    out.push({ label: "eu*", insertText: "eu*", detail: "east, top half, open", kind: "state" });
    out.push({ label: "*", insertText: "*", detail: "open", kind: "state" });
  } else if (blockId.endsWith("_stairs")) {
    for (const d of ["e", "w", "n", "s"]) {
      const detail = `${dirNames[d]}, upside down`;
      out.push({ label: `${d}u`, insertText: `${d}u`, detail, kind: "state" });
    }
  } else if (blockId.endsWith("_slab")) {
    out.push({ label: "u", insertText: "u", detail: "top slab", kind: "state" });
    out.push({ label: "d", insertText: "d", detail: "bottom slab", kind: "state" });
    out.push({ label: "ud", insertText: "ud", detail: "double slab", kind: "state" });
  }
  return out;
}

/** What can follow a block's name in a cell or in an `insert`. Undefined where only a name goes. */
function completeBlockState(
  cellBefore: string,
  offset: number,
  ctx: CompletionContext,
  legend?: Map<string, string>,
): CompletionResult | null | undefined {
  const blockOf = (name: string) => (legend ? legend.get(name) : name);

  // Item IDs inside an item frame `If:e=item` or `Cm:w+If:e=item`
  const frameItemMatch = cellBefore.match(/(?:^|\s|\+)([A-Za-z0-9_]+):[neswud]?=([a-z0-9_]*)$/i);
  if (frameItemMatch) {
    const sym = frameItemMatch[1]!;
    const q = frameItemMatch[2]!;
    const blockId = blockOf(sym) ?? sym;
    if (FRAMES.has(blockId)) {
      const items = rankAndFilter(
        ctx.itemIds().map((id) => ({
          label: id,
          insertText: id,
          detail: "frame item",
          kind: "item" as const,
        })),
        q,
      );
      return items.length ? { replaceStart: offset - q.length, replaceEnd: offset, items } : null;
    }
  }

  // Raw blockstate `[prop=val]` inside a cell
  const propValMatch = cellBefore.match(
    /([A-Za-z0-9_]+)(?::[^[\s]*)?\[(?:[^\]=]*,\s*)?([a-z0-9_]+)=([a-z0-9_]*)$/i,
  );
  if (propValMatch) {
    const sym = propValMatch[1]!;
    const propName = propValMatch[2]!.toLowerCase();
    const q = propValMatch[3]!;
    const blockId = blockOf(sym) ?? sym;
    const vals = ctx.blockProps(blockId).get(propName) ?? [];
    const items = rankAndFilter(
      vals.map((v) => ({
        label: v,
        insertText: v,
        detail: `${propName} value`,
        kind: "value" as const,
      })),
      q,
    );
    return items.length ? { replaceStart: offset - q.length, replaceEnd: offset, items } : null;
  }

  const propKeyMatch = cellBefore.match(
    /([A-Za-z0-9_]+)(?::[^[\s]*)?\[(?:[^\]]*,\s*)?([a-z0-9_]*)$/i,
  );
  if (propKeyMatch) {
    const sym = propKeyMatch[1]!;
    const q = propKeyMatch[2]!;
    const blockId = blockOf(sym) ?? sym;
    const props = ctx.blockProps(blockId);
    const items = rankAndFilter(
      [...props.entries()].map(([k, vals]) => ({
        label: k,
        insertText: `${k}=`,
        syntax: vals.slice(0, 4).join(" | "),
        kind: "property" as const,
      })),
      q,
    );
    return items.length ? { replaceStart: offset - q.length, replaceEnd: offset, items } : null;
  }

  // Direction/setting after `Sym:`
  const stateMatch = cellBefore.match(/(?:^|\s|\+)([A-Za-z0-9_]+):([a-z0-9*^=-]*)$/i);
  if (stateMatch) {
    const sym = stateMatch[1]!;
    const q = stateMatch[2]!;
    const blockId = blockOf(sym);
    if (blockId) {
      const items = rankAndFilter(stateSuggestionsForBlock(blockId), q);
      if (items.length) return { replaceStart: offset - q.length, replaceEnd: offset, items };
    }
    return null;
  }
  return undefined;
}

/**
 * Computes context-aware completions at `offset` in `source`.
 * Returns `null` when no popup should be shown automatically.
 */
export function getCompletions(
  source: string,
  offset: number,
  context: CompletionContext,
): CompletionResult | null {
  const ctx: CompletionContext = {
    ...context,
    blockIds: () => {
      const ids = context.blockIds();
      return ids.includes("redstone_dust") ? ids : [...ids, "redstone_dust"];
    },
  };
  const { section, lineStart, inSubcomponent, subcomponentName, inline } = detectSectionAt(
    source,
    offset,
  );
  const activeSub = findActiveSubcomponent(ctx.doc, subcomponentName);
  const lineBefore = source.slice(lineStart, offset);
  const indent = lineBefore.length - lineBefore.trimStart().length;
  const trimmedBefore = lineBefore.trimStart();
  const explicit = Boolean(ctx.explicit);

  // Free text
  if (section === "description" && indent > 0) return null;

  // Never auto-pop inside comments
  if (trimmedBefore.startsWith("#")) return null;

  // 1. Header value completion (`tier: ...`, `tags: ...`)
  if (indent === 0) {
    const tierMatch = lineBefore.match(/^tier:\s*([a-z-]*)$/i);
    if (tierMatch) {
      const q = tierMatch[1]!;
      const items = rankAndFilter(
        [
          {
            label: "component",
            insertText: "component",
            detail: "reusable circuit",
            kind: "value",
          },
          { label: "build", insertText: "build", detail: "complete contraption", kind: "value" },
        ],
        q,
      );
      return items.length ? { replaceStart: offset - q.length, replaceEnd: offset, items } : null;
    }
    const labelMatch = lineBefore.match(/^(tags|category|layout|author):((?:[^,]*,)*)\s*([^,]*)$/i);
    if (labelMatch) {
      const name = labelMatch[1]!.toLowerCase() as "tags" | Attribute;
      const q = labelMatch[3]!;
      const used = labelMatch[2]!.split(",").map((label) => label.trim().toLowerCase());
      const labels = name === "layout" ? LAYOUTS : (ctx.libraryLabels?.(name) ?? []);
      const items = rankAndFilter(
        labels
          .filter((label) => !used.includes(label.toLowerCase()))
          .map((label) => ({ label, insertText: label, kind: "value" as const })),
        q,
      );
      return items.length ? { replaceStart: offset - q.length, replaceEnd: offset, items } : null;
    }
  }

  // 2. Inside `{ ... }` option bag (works on top-level slice/subcomponent/build, params, and inserts)
  const { at: lastOpenBrace, direct } = openBraceIn(lineBefore);
  if (lastOpenBrace >= 0 && !(section === "slice" && trimmedBefore.startsWith("|"))) {
    const insideBrace = lineBefore.slice(lastOpenBrace + 1);

    // Check if inside `params: { ... }` on an insert line
    const nestedParamsMatch = lineBefore.match(
      /(?:insert|draw|punch)\s+(?:"([^"]+)"|([a-z_][a-z0-9_-]*)).*params:\s*\{\s*(?:[^}]*,\s*)?([a-z0-9_-]*)$/i,
    );
    if (nestedParamsMatch) {
      const rawTarget = nestedParamsMatch[1] ?? nestedParamsMatch[2] ?? "";
      const localSub =
        section === "shape"
          ? ctx.doc?.shapes.find(({ name }) => name === rawTarget)
          : findActiveSubcomponent(ctx.doc, rawTarget);
      const isReady = !localSub && section === "shape" && isReadyMade(rawTarget);
      let paramNames: string[] = [];
      const imported = ctx.doc && importedPart(ctx.doc, rawTarget);
      if (localSub?.params?.length) {
        paramNames = localSub.params.map((p) => p.name);
      } else if (isReady) {
        paramNames = READY_MADE[rawTarget]!.params;
      } else if (imported) {
        const parts = ctx.resolveLibraryParts?.(imported.from.path) ?? [];
        paramNames = parts.find((p) => p.name === imported.part)?.params ?? [];
      } else if (ctx.resolveLibraryParams) {
        const resolvedPath = ctx.doc?.imports.find((u) => u.alias === rawTarget)?.path ?? rawTarget;
        paramNames = ctx.resolveLibraryParams(resolvedPath);
      }
      const q = nestedParamsMatch[3]!;
      const items = rankAndFilter(
        paramNames.map((p) => ({
          label: p,
          insertText: `${p}: `,
          detail: isReady
            ? describeShapeParam(p)?.detail
            : `${localSub?.kind ?? (imported ? "part" : "component")} param`,
          kind: "property" as const,
        })),
        q,
      );
      if (items.length) return { replaceStart: offset - q.length, replaceEnd: offset, items };
    }

    // Scoped qualifier inside option expressions (`inner.`, `outer.`, `global.`)
    const scopedInBrace = completeScopedQualifier(lineBefore, offset, ctx, activeSub);
    if (scopedInBrace) return scopedInBrace;

    // Pipe function inside option expressions (`repeat-index >> ev...`)
    const pipeInBrace = insideBrace.match(/>>\s+([a-z0-9_-]*)$/i);
    if (pipeInBrace) {
      const q = pipeInBrace[1]!;
      const items = rankAndFilter(BUILTIN_PIPE_FNS, q);
      if (items.length) return { replaceStart: offset - q.length, replaceEnd: offset, items };
    }

    // Option value position: `key: <val>`
    const valMatch = insideBrace.match(/(?:^|[,{])\s*([a-z-]+)\s*:\s*([a-z0-9_-]*)$/i);
    if (valMatch) {
      const key = valMatch[1]!.toLowerCase();
      const q = valMatch[2]!;
      const enumOpts = OPTION_VALUES[key];
      if (enumOpts) {
        const items = rankAndFilter(enumOpts, q);
        if (items.length) return { replaceStart: offset - q.length, replaceEnd: offset, items };
      }
    }

    // General expression value inside option bag (e.g. `params: { sticky-block: repeat-index >> even ? slime_... }`)
    const keyMatch = direct ? insideBrace.match(/(?:^|,)\s*([a-z-]*)$/i) : null;
    const braceExprWord = keyMatch
      ? null
      : insideBrace.match(/(?::\s*|[?([,+*/%-]\s+)([a-z_][a-z0-9_-]*)$/i);
    if (braceExprWord && (explicit || braceExprWord[1]!.length >= 1)) {
      const q = braceExprWord[1]!;
      const pool: CompletionItem[] = [
        ...collectScopeVarItems(ctx.doc, activeSub, true),
        ...SCOPE_QUALIFIER_ITEMS,
        ...BUILTIN_PIPE_FNS,
        ...ctx.blockIds().map((id) => ({
          label: id,
          insertText: id,
          detail: "block",
          kind: "block" as const,
        })),
      ];
      const items = rankAndFilter(pool, q);
      if (items.length) return { replaceStart: offset - q.length, replaceEnd: offset, items };
    }

    // Option key position: `{ <key>` or `, <key>`
    if (keyMatch && (explicit || keyMatch[1]!.length >= 1)) {
      const q = keyMatch[1]!;
      // It can be on a later line than the word it belongs to, after the points of a polygon.
      const step = [...source.slice(0, offset).matchAll(/^\s*(draw|punch)\b\s*(polygon\b)?/gm)].at(
        -1,
      );
      const stepOptions = step?.[1] === "punch" ? PUNCH_OPTION_KEYS : DRAW_OPTION_KEYS;
      const pool =
        section === "params"
          ? PARAM_OPTION_KEYS
          : /^\s*(?:slice|shape)\b/i.test(lineBefore)
            ? SLICE_OPTION_KEYS
            : /^\s*(?:subcomponent|build)\b/i.test(lineBefore)
              ? CONTAINER_OPTION_KEYS
              : section !== "shape"
                ? INSERT_OPTION_KEYS
                : stepOptions.filter((item) => item !== STEP_PARAMS || !step?.[2]);
      const items = rankAndFilter(pool, q);
      if (items.length) return { replaceStart: offset - q.length, replaceEnd: offset, items };
    }
  }

  // 3. Top-level section keywords (indent === 0)
  if (indent === 0) {
    const wordMatch = lineBefore.match(/^([a-z][a-z0-9-]*)$/i);
    if (wordMatch || (explicit && lineBefore === "")) {
      const q = wordMatch?.[1] ?? "";
      const items = rankAndFilter(TOP_LEVEL_ITEMS, q);
      return items.length ? { replaceStart: offset - q.length, replaceEnd: offset, items } : null;
    }
    return null;
  }

  // 4. Inside `legend:` -> vars, scope qualifiers, and Minecraft block IDs after `=`
  if (section === "legend") {
    const scoped = completeScopedQualifier(lineBefore, offset, ctx, activeSub);
    if (scoped) return scoped;

    const pipeMatch = lineBefore.match(/>>\s+([a-z0-9_-]*)$/i);
    if (pipeMatch) {
      const q = pipeMatch[1]!;
      const items = rankAndFilter(BUILTIN_PIPE_FNS, q);
      return items.length ? { replaceStart: offset - q.length, replaceEnd: offset, items } : null;
    }

    const eqIdx = lineBefore.indexOf("=");
    if (eqIdx !== -1) {
      const rhs = lineBefore.slice(eqIdx + 1);
      const wordMatch = rhs.match(/(?:^\s*|[\s([,?:])([a-z0-9_-]*)$/i);
      if (wordMatch && (explicit || wordMatch[1]!.length >= 1)) {
        const q = wordMatch[1]!;
        const pool: CompletionItem[] = [
          ...collectScopeVarItems(ctx.doc, activeSub, false),
          ...SCOPE_QUALIFIER_ITEMS,
          ...ctx.blockIds().map((id) => ({
            label: id,
            insertText: id,
            detail: "block",
            kind: "block" as const,
          })),
        ];
        const items = rankAndFilter(pool, q);
        return items.length ? { replaceStart: offset - q.length, replaceEnd: offset, items } : null;
      }
    }
    return null;
  }

  // 5. Inside `imports:` -> library schematic paths inside `"..."`
  if (section === "imports") {
    const m = lineBefore.match(/^\s*[a-z_][a-z0-9_-]*\s*=\s*"([^"]*)$/i);
    if (m) {
      const q = m[1]!;
      const hasClosingQuote = source[offset] === '"';
      const items = rankAndFilter(
        ctx.libraryEntries().map((e) => ({
          label: e.path,
          insertText: hasClosingQuote ? e.path : `${e.path}"`,
          detail: e.variant ? `${e.name} (${e.variant})` : e.name,
          kind: "component" as const,
        })),
        q,
      );
      return items.length ? { replaceStart: offset - q.length, replaceEnd: offset, items } : null;
    }
    return null;
  }

  // 6. Inside `slice` pipe rows: legend symbols, `:dir`/settings, and `[blockstate=val]`
  if (section === "slice" && trimmedBefore.startsWith("|")) {
    const lastPipe = lineBefore.lastIndexOf("|");
    const cellBefore = lineBefore.slice(lastPipe + 1);
    const scopedLegend = getScopedLegend(ctx.doc, inSubcomponent ? activeSub : undefined);
    const legendMap = new Map(scopedLegend.map((l) => [l.symbol, l.blockId]));

    const inState = completeBlockState(cellBefore, offset, ctx, legendMap);
    if (inState !== undefined) return inState;

    // 6c. Legend symbol at start of cell (or after `+` rider)
    const symMatch = cellBefore.match(/(?:^\s*|\+)([A-Za-z0-9_]*)$/);
    if (symMatch && (explicit || symMatch[1]!.length >= 1)) {
      const q = symMatch[1]!;
      const items: CompletionItem[] = scopedLegend.map((l) => ({
        label: l.symbol,
        insertText: l.symbol,
        detail: l.detail,
        kind: "symbol",
      }));
      if (!cellBefore.includes("+")) {
        items.push({ label: ".", insertText: ".", detail: "air", kind: "value" });
      }
      const ranked = rankAndFilter(items, q);
      return ranked.length
        ? { replaceStart: offset - q.length, replaceEnd: offset, items: ranked }
        : null;
    }
    return null;
  }

  // 6d. Inside `shape`
  if (section === "shape") {
    const quoted = lineBefore.match(/^\s*(?:draw|punch)\s+"([^"]*)$/);
    const bare = lineBefore.match(/^\s*(?:draw|punch)\s+([a-z0-9_.-]*)$/i);
    if (quoted || (bare && (explicit || bare[1]))) {
      const q = (quoted ?? bare)![1]!;
      const end = source[offset] === '"' ? "" : '"';
      const items = rankAndFilter(
        quoted
          ? shapeItems(ctx, subcomponentName, (name) => `${name}${end}`)
          : [...shapeItems(ctx, subcomponentName, (name) => `"${name}"`), POLYGON],
        q,
      );
      return items.length ? { replaceStart: offset - q.length, replaceEnd: offset, items } : null;
    }
    const start = lineBefore.match(/^\s*([a-z]*)$/i);
    if (start && (explicit || start[1])) {
      const q = start[1]!;
      // Nothing can give params to a shape without a name.
      const isNamed = !inline && subcomponentName !== undefined;
      const items = rankAndFilter(
        SHAPE_STATEMENTS.filter(({ label }) => isNamed || label !== "params:").map((item) =>
          item.label.endsWith(":")
            ? { ...item, insertText: `${item.label}\n${" ".repeat(indent + 2)}` }
            : item,
        ),
        q,
      );
      return items.length ? { replaceStart: offset - q.length, replaceEnd: offset, items } : null;
    }
  }

  // 7. Inside `build:` / `subcomponent:`
  if (section === "build" || section === "subcomponent") {
    // 7a. Inside quoted insert target: `insert "<caret>"`
    const quotedInsert = lineBefore.match(/^\s*insert\s+"([^"]*)$/i);
    if (quotedInsert) {
      const q = quotedInsert[1]!;
      const inState = completeBlockState(q, offset, ctx);
      if (inState !== undefined) return inState;
      const hasClosingQuote = source[offset] === '"';
      const quote = hasClosingQuote ? "" : '"';
      const candidates: CompletionItem[] = [];
      for (const s of activeSub?.slices ?? []) {
        if (s.name) {
          candidates.push({
            label: s.name,
            insertText: `${s.name}${quote}`,
            detail: "subcomponent slice",
            kind: "component",
          });
        }
      }
      for (const s of ctx.doc?.slices ?? []) {
        if (s.name) {
          candidates.push({
            label: s.name,
            insertText: `${s.name}${quote}`,
            detail: "local slice",
            kind: "component",
          });
        }
      }
      for (const sub of ctx.doc?.subcomponents ?? []) {
        candidates.push({
          label: sub.name,
          insertText: `${sub.name}${quote}`,
          detail: "local subcomponent",
          kind: "component",
        });
      }
      for (const shape of ctx.doc?.shapes ?? []) {
        if (!shape.name || !hasBlocks(shape, ctx.doc!.shapes)) continue;
        candidates.push({
          label: shape.name,
          insertText: `${shape.name}${quote}`,
          detail: "local shape",
          kind: "component",
        });
      }
      candidates.push(...importItems(ctx, (name) => `${name}${quote}`));
      for (const entry of ctx.libraryEntries()) {
        candidates.push({
          label: entry.path,
          insertText: `${entry.path}${quote}`,
          detail: entry.variant ? `${entry.name} (${entry.variant})` : entry.name,
          kind: "component",
        });
      }
      for (const bid of ctx.blockIds()) {
        candidates.push({
          label: bid,
          insertText: `${bid}${quote}`,
          detail: "1×1×1 block",
          kind: "block",
        });
      }
      const items = rankAndFilter(candidates, q);
      return items.length ? { replaceStart: offset - q.length, replaceEnd: offset, items } : null;
    }

    // 7b. Right after `insert ` (unquoted alias or quick quoted target)
    const bareInsert = lineBefore.match(/^\s*insert\s+([a-z0-9_.-]*)$/i);
    if (bareInsert && (explicit || bareInsert[1]!.length >= 1)) {
      const q = bareInsert[1]!;
      const candidates: CompletionItem[] = [];
      candidates.push(...importItems(ctx, (name) => (name.includes(".") ? `"${name}"` : name)));
      for (const s of ctx.doc?.slices ?? []) {
        if (s.name) {
          candidates.push({
            label: `"${s.name}"`,
            insertText: `"${s.name}"`,
            detail: "local slice",
            kind: "component",
          });
        }
      }
      for (const sub of ctx.doc?.subcomponents ?? []) {
        candidates.push({
          label: `"${sub.name}"`,
          insertText: `"${sub.name}"`,
          detail: "local subcomponent",
          kind: "component",
        });
      }
      for (const shape of ctx.doc?.shapes ?? []) {
        if (!shape.name || !hasBlocks(shape, ctx.doc!.shapes)) continue;
        const name = `"${shape.name}"`;
        candidates.push({
          label: name,
          insertText: name,
          detail: "local shape",
          kind: "component",
        });
      }
      const items = rankAndFilter(candidates, q);
      return items.length ? { replaceStart: offset - q.length, replaceEnd: offset, items } : null;
    }

    // 7c. Start of statement inside `build:` / `subcomponent:`
    const stmtMatch = lineBefore.match(/^\s*([a-z]*)$/i);
    if (stmtMatch && (explicit || stmtMatch[1]!.length >= 1)) {
      const q = stmtMatch[1]!;
      const baseStmts: CompletionItem[] = [
        {
          label: "insert",
          insertText: 'insert "" { at: [0, 0, 0] }',
          cursorOffset: 8,
          detail: "place slice/component/block",
          kind: "keyword",
        },
        {
          label: "slice",
          insertText: "slice { plane: xy }:\n    | ",
          detail: "inline anonymous slice",
          kind: "keyword",
        },
        {
          label: "shape",
          insertText: "shape { plane: xz }:\n    draw ",
          detail: "inline anonymous shape",
          kind: "keyword",
        },
      ];
      if (section === "subcomponent") {
        baseStmts.push(
          {
            label: "params:",
            insertText: "params:\n    ",
            detail: "subcomponent parameters",
            kind: "keyword",
          },
          {
            label: "derived:",
            insertText: "derived:\n    ",
            detail: "subcomponent derived values",
            kind: "keyword",
          },
          {
            label: "legend:",
            insertText: "legend:\n    ",
            detail: "subcomponent local legend",
            kind: "keyword",
          },
        );
      }
      const items = rankAndFilter(baseStmts, q);
      return items.length ? { replaceStart: offset - q.length, replaceEnd: offset, items } : null;
    }
  }

  // 8. Expressions in `derived:`, `params:`, and `notes:` inventory blocks
  const inPoints = section === "shape" && /\bpolygon\b|^\s*[[\]]/.test(lineBefore);
  if (section === "derived" || section === "params" || section === "notes" || inPoints) {
    // Item IDs inside `stack("...")` or `inventory: ["..."]`
    const itemStrMatch = lineBefore.match(/(?:stack\(|inventory:\s*\[[^\]]*)"([a-z0-9_]*)$/i);
    if (itemStrMatch) {
      const q = itemStrMatch[1]!;
      const hasClosingQuote = source[offset] === '"';
      const items = rankAndFilter(
        ctx.itemIds().map((id) => ({
          label: id,
          insertText: hasClosingQuote ? id : `${id}"`,
          detail: "item",
          kind: "item" as const,
        })),
        q,
      );
      return items.length ? { replaceStart: offset - q.length, replaceEnd: offset, items } : null;
    }

    // Scoped qualifiers (`inner.`, `outer.`, `global.`)
    const scoped = completeScopedQualifier(lineBefore, offset, ctx, activeSub);
    if (scoped) return scoped;

    // Pipe functions right after `>> `
    const pipeMatch = lineBefore.match(/>>\s+([a-z0-9_-]*)$/i);
    if (pipeMatch) {
      const q = pipeMatch[1]!;
      const items = rankAndFilter(BUILTIN_PIPE_FNS, q);
      return items.length ? { replaceStart: offset - q.length, replaceEnd: offset, items } : null;
    }

    // General expression identifiers (vars + scope qualifiers + built-in functions + global block IDs)
    const exprWord = lineBefore.match(/(?:=|[\s([,+*/%?:|-])([a-z_][a-z0-9_-]*)$/i);
    if (exprWord && (explicit || exprWord[1]!.length >= 1)) {
      const q = exprWord[1]!;
      const vars = collectScopeVarItems(ctx.doc, inSubcomponent ? activeSub : undefined, true);
      const blocks =
        section === "params" || section === "derived"
          ? ctx.blockIds().map((id) => ({
              label: id,
              insertText: id,
              detail: "block",
              kind: "block" as const,
            }))
          : [];
      const items = rankAndFilter(
        [...vars, ...SCOPE_QUALIFIER_ITEMS, ...BUILTIN_PIPE_FNS, ...blocks],
        q,
      );
      return items.length ? { replaceStart: offset - q.length, replaceEnd: offset, items } : null;
    }
  }

  return null;
}

/** The properties of a block that an `insert` names with a state: `insert "oak_stairs:e"`. */
function completeInsertedBlock(
  source: string,
  offset: number,
  lineStart: number,
  ctx: CompletionContext,
  blockSchema: (id: string) => BlockstateSchema,
): SliceCellCompletion | null {
  const line = source.slice(lineStart).split("\n", 1)[0]!;
  const m = line.match(/^(\s*insert\s+"(?:minecraft:)?)(([a-z0-9_]+)[:[][^"{]*)/);
  if (!m) return null;
  const [, before, rawToken, symbol] = m as unknown as [string, string, string, string];
  const blockId = BLOCK_ALIASES[symbol] ?? symbol;
  const tokenStart = lineStart + before.length;
  const tokenEnd = tokenStart + rawToken.length;
  if (offset < tokenStart || offset > tokenEnd) return null;
  // The name of an item in a frame has its own list.
  const item = FRAMES.has(blockId) ? rawToken.indexOf("=") : -1;
  if (item !== -1 && offset > tokenStart + item) return null;
  if (!ctx.blockIds().includes(blockId)) return null;

  const schema = blockSchema(blockId);
  const groups = getBlockPropertyGroups(blockId, schema);
  if (!groups.primary.length && !groups.more.length) return null;
  const block = {
    symbol,
    blockId,
    schema,
    groups,
    activeValues: readCellProperties(blockId, rawToken, schema),
    autoExpandMore: rawToken.includes("["),
  };
  return { active: { tokenStart, tokenEnd, rawToken, isRider: false, symbols: [], block } };
}

/**
 * Computes grouped blockstate + symbol completions when the caret is inside a `slice` pipe cell,
 * or on the state of a block that is inserted by name.
 * Returns `null` when outside a slice cell or when no symbols/properties apply.
 */
export function getSliceCellAutocomplete(
  source: string,
  offset: number,
  ctx: CompletionContext,
): SliceCellCompletion | null {
  if (!ctx.blockSchema) return null;
  const { section, lineStart, inSubcomponent, subcomponentName } = detectSectionAt(source, offset);
  if (section === "build" || section === "subcomponent") {
    return completeInsertedBlock(source, offset, lineStart, ctx, ctx.blockSchema);
  }
  if (section !== "slice") return null;
  const activeSub = inSubcomponent ? findActiveSubcomponent(ctx.doc, subcomponentName) : undefined;
  const scopedLegend = getScopedLegend(ctx.doc, activeSub);

  const lineEndIdx = source.indexOf("\n", lineStart);
  const lineEnd = lineEndIdx === -1 ? source.length : lineEndIdx;
  const line = source.slice(lineStart, lineEnd).replace(/\r$/, "");
  if (!line.trimStart().startsWith("|")) return null;

  const relOff = offset - lineStart;
  const prevPipe = line.lastIndexOf("|", Math.max(0, relOff - 1));
  if (prevPipe === -1) return null;
  const nextPipeRel = line.indexOf("|", relOff);
  const cellStart = lineStart + prevPipe + 1;
  const cellEnd = nextPipeRel === -1 ? lineStart + line.length : lineStart + nextPipeRel;
  const cellText = source.slice(cellStart, cellEnd);

  // Locate the first token inside the pipe cell (the block spec, before any trailing note numbers).
  let tokRelStart = 0;
  while (
    tokRelStart < cellText.length &&
    (cellText[tokRelStart] === " " || cellText[tokRelStart] === "\t")
  ) {
    tokRelStart++;
  }
  let tokRelEnd = tokRelStart;
  let brace = 0;
  let bracket = 0;
  while (tokRelEnd < cellText.length) {
    const ch = cellText[tokRelEnd]!;
    if (ch === "{") brace++;
    else if (ch === "}") brace = Math.max(0, brace - 1);
    else if (ch === "[") bracket++;
    else if (ch === "]") bracket = Math.max(0, bracket - 1);
    else if ((ch === " " || ch === "\t") && brace === 0 && bracket === 0) break;
    tokRelEnd++;
  }

  const tokenStart = cellStart + tokRelStart;
  const tokenEnd = cellStart + tokRelEnd;

  // Empty cell: only show symbols on explicit Ctrl+Space
  if (tokRelStart === tokRelEnd) {
    if (!ctx.explicit) return null;
    const symbols = scopedLegend.map((l) => ({
      symbol: l.symbol,
      blockId: l.blockId || l.detail,
      isExact: false,
    }));
    if (symbols.length === 0) return null;
    return {
      active: {
        tokenStart: offset,
        tokenEnd: offset,
        rawToken: "",
        isRider: false,
        symbols,
      },
    };
  }

  // Caret is past the block token (e.g. after a space for a note number): don't interfere
  if (offset < tokenStart || offset > tokenEnd) return null;

  const rawToken = source.slice(tokenStart, tokenEnd);
  if (rawToken === ".") return null;

  const legendEntries = scopedLegend;
  const legendMap = new Map(legendEntries.map((l) => [l.symbol, l.blockId]));

  // Handle `+rider` syntax (`Cm:w+If:e`, `Pr:e+Mc:e`): only surface rider when `+` is already present.
  const plusIdx = rawToken.indexOf("+");
  const baseSym = (plusIdx === -1 ? rawToken : rawToken.slice(0, plusIdx))
    .split("[")[0]!
    .split(":")[0]!;
  const baseBlockId = legendMap.get(baseSym);

  const isValidRider = (blockId: string) =>
    FRAMES.has(blockId) ||
    MOBS.has(blockId) ||
    (Boolean(baseBlockId && RAILS.has(baseBlockId)) && CARTS.has(blockId));

  const buildSegment = (
    segStart: number,
    segEnd: number,
    isRider: boolean,
  ): SliceSegmentCompletion | null => {
    const segToken = source.slice(segStart, segEnd);
    const hasMeta = segToken.includes(":") || segToken.includes("[");
    const sym = segToken.split("[")[0]!.split(":")[0]!;
    const exactBlockId = legendMap.get(sym);

    const candidateEntries = isRider
      ? legendEntries.filter((l) => isValidRider(l.blockId))
      : legendEntries;

    let symbols: Array<{ symbol: string; blockId: string; isExact: boolean }> = [];
    if (!hasMeta) {
      const q = sym.toLowerCase();
      const starts = candidateEntries.filter((l) => l.symbol.toLowerCase().startsWith(q));
      const contains = candidateEntries.filter(
        (l) => !l.symbol.toLowerCase().startsWith(q) && l.symbol.toLowerCase().includes(q),
      );
      const matched = [...starts, ...contains].slice(0, 12);
      if (!(exactBlockId && matched.length === 1 && matched[0]!.symbol === sym)) {
        symbols = matched.map((l) => ({
          symbol: l.symbol,
          blockId: l.blockId,
          isExact: l.symbol === sym,
        }));
      }
    }

    let block: SliceSegmentCompletion["block"];
    if (exactBlockId && (!isRider || isValidRider(exactBlockId))) {
      const schema = ctx.blockSchema!(exactBlockId);
      const groups = getBlockPropertyGroups(exactBlockId, schema);
      if (groups.primary.length > 0 || groups.more.length > 0) {
        block = {
          symbol: sym,
          blockId: exactBlockId,
          schema,
          groups,
          activeValues: readCellProperties(exactBlockId, segToken, schema),
          autoExpandMore: segToken.includes("["),
        };
      }
    }

    if (symbols.length === 0 && !block) return null;
    return { tokenStart: segStart, tokenEnd: segEnd, rawToken: segToken, isRider, symbols, block };
  };

  const inRider = plusIdx !== -1 && offset > tokenStart + plusIdx;
  const activeStart = inRider ? tokenStart + plusIdx + 1 : tokenStart;
  const activeEnd = !inRider && plusIdx !== -1 ? tokenStart + plusIdx : tokenEnd;
  const activeToken = source.slice(activeStart, activeEnd);
  const activeSym = activeToken.split("[")[0]!.split(":")[0]!;
  const activeBlockId = legendMap.get(activeSym);

  // When typing an item ID after `=` on an item frame (e.g. `If:e=dia` or `Cm:w+If:e=dia`),
  // let the flat item-ID completer handle it.
  if (activeBlockId && FRAMES.has(activeBlockId)) {
    const eqRel = activeToken.indexOf("=");
    if (eqRel !== -1 && offset > activeStart + eqRel) {
      return null;
    }
  }

  const active = buildSegment(activeStart, activeEnd, inRider);
  const companion =
    plusIdx !== -1
      ? inRider
        ? buildSegment(tokenStart, tokenStart + plusIdx, false)
        : buildSegment(tokenStart + plusIdx + 1, tokenEnd, true)
      : null;

  if (!active) {
    // Even if base block has no properties (e.g. `S+If:e`), still allow accessing the rider via Tab.
    if (companion) {
      return {
        active: {
          tokenStart: activeStart,
          tokenEnd: activeEnd,
          rawToken: activeToken,
          isRider: inRider,
          symbols: [],
        },
        companion,
      };
    }
    return null;
  }

  return companion ? { active, companion } : { active };
}
