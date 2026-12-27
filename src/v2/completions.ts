// Context-aware autocomplete engine for v2 text schematics.
import { ATTRIBUTES, LAYOUTS, type Attribute } from "../tags";
import { CARTS, RAILS } from "../carts";
import { FRAMES } from "../frames";
import { MOBS } from "../mobs";
import { kindOf, LIQUIDS } from "../parser";
import type { BlockstateSchema } from "../resources";
import {
  importedPart,
  type DocumentNode,
  type LegendEntryNode,
  type partsOf,
  type SubcomponentNode,
} from "./ast";
import { getBlockPropertyGroups, readCellProperties, type BlockPropertyGroups } from "./cell-props";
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
  /** The subcomponents and named slices of a library schematic. */
  resolveLibraryParts?: (path: string) => ReturnType<typeof partsOf>;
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
  { label: "tier:", insertText: "tier: ", detail: "component | build", kind: "keyword" },
  { label: "variant:", insertText: "variant: ", detail: "variant label", kind: "keyword" },
  { label: "tags:", insertText: "tags: ", detail: "any words to find it by", kind: "keyword" },
  { label: "category:", insertText: "category: ", detail: "what it is for", kind: "keyword" },
  { label: "layout:", insertText: "layout: ", detail: LAYOUTS.join(" | "), kind: "keyword" },
  { label: "author:", insertText: "author: ", detail: "who designed it", kind: "keyword" },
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
    detail: "minimum of args",
    kind: "function",
  },
  {
    label: "max",
    insertText: "max()",
    cursorOffset: 4,
    detail: "maximum of args",
    kind: "function",
  },
  {
    label: "clamp",
    insertText: "clamp(1, 320)",
    cursorOffset: 6,
    detail: "clamp(val, min, max)",
    kind: "function",
  },
  { label: "mod", insertText: "mod()", cursorOffset: 4, detail: "modulo", kind: "function" },
  {
    label: "pow",
    insertText: "pow()",
    cursorOffset: 4,
    detail: "exponentiation",
    kind: "function",
  },
  { label: "sqrt", insertText: "sqrt", detail: "square root", kind: "function" },
  { label: "odd", insertText: "odd", detail: "true if integer is odd", kind: "function" },
  { label: "even", insertText: "even", detail: "true if integer is even", kind: "function" },
  {
    label: "if",
    insertText: "if(, , )",
    cursorOffset: 3,
    detail: "if(cond, then, else)",
    kind: "function",
  },
  {
    label: "stack",
    insertText: 'stack("", 1)',
    cursorOffset: 7,
    detail: "inventory item stack",
    kind: "function",
  },
  {
    label: "pad",
    insertText: "pad(5)",
    cursorOffset: 4,
    detail: "pad inventory to N slots",
    kind: "function",
  },
];

const INSERT_OPTION_KEYS: CompletionItem[] = [
  {
    label: "at",
    insertText: "at: [0, 0, 0]",
    cursorOffset: 5,
    detail: "[x, y, z] position",
    kind: "property",
  },
  {
    label: "offset",
    insertText: "offset: [0, 0, 0]",
    cursorOffset: 9,
    detail: "[dx, dy, dz] stack offset",
    kind: "property",
  },
  { label: "rotate", insertText: "rotate: ", detail: "90cw | 90ccw | 180 | 270", kind: "property" },
  { label: "flip", insertText: "flip: ", detail: "x | z | [x, z]", kind: "property" },
  {
    label: "repeat",
    insertText: "repeat: ",
    detail: "N | { x: N } | [{ count, step }]",
    kind: "property",
  },
  {
    label: "repeat-step",
    insertText: "repeat-step: ",
    detail: "custom repeat stride",
    kind: "property",
  },
  {
    label: "repeat-gap",
    insertText: "repeat-gap: ",
    detail: "empty blocks between repeats",
    kind: "property",
  },
  {
    label: "repeat-overlap",
    insertText: "repeat-overlap: ",
    detail: "error | replace | keep",
    kind: "property",
  },
  { label: "overlap", insertText: "overlap: ", detail: "error | replace | keep", kind: "property" },
  {
    label: "overlap-mode",
    insertText: "overlap-mode: ",
    detail: "bounding-box | non-air",
    kind: "property",
  },
  {
    label: "params",
    insertText: "params: {  }",
    cursorOffset: 10,
    detail: "override child params",
    kind: "property",
  },
  {
    label: "interactive",
    insertText: "interactive: false",
    detail: "false: point at what is behind it",
    kind: "property",
  },
];

const SLICE_OPTION_KEYS: CompletionItem[] = [
  { label: "plane", insertText: "plane: ", detail: "xy | xz | zy", kind: "property" },
  {
    label: "at",
    insertText: "at: [0, 0, 0]",
    cursorOffset: 5,
    detail: "[x, y, z] position",
    kind: "property",
  },
  { label: "overlap", insertText: "overlap: ", detail: "error | replace | keep", kind: "property" },
  {
    label: "overlap-mode",
    insertText: "overlap-mode: ",
    detail: "bounding-box | non-air",
    kind: "property",
  },
  {
    label: "interactive",
    insertText: "interactive: false",
    detail: "false: point at what is behind it",
    kind: "property",
  },
];

const CONTAINER_OPTION_KEYS: CompletionItem[] = [
  { label: "stack", insertText: "stack: ", detail: "x | -x | y | -y | z | -z", kind: "property" },
  { label: "overlap", insertText: "overlap: ", detail: "error | replace | keep", kind: "property" },
  {
    label: "overlap-mode",
    insertText: "overlap-mode: ",
    detail: "bounding-box | non-air",
    kind: "property",
  },
];

const PARAM_OPTION_KEYS: CompletionItem[] = [
  { label: "min", insertText: "min: ", detail: "minimum value", kind: "property" },
  { label: "max", insertText: "max: ", detail: "maximum value", kind: "property" },
  { label: "step", insertText: "step: ", detail: "UI increment step", kind: "property" },
  {
    label: "options",
    insertText: "options: []",
    cursorOffset: 10,
    detail: "allowed enum values",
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

type SectionKind =
  | "top"
  | "imports"
  | "params"
  | "derived"
  | "legend"
  | "slice"
  | "subcomponent"
  | "build"
  | "notes";

function detectSectionAt(
  source: string,
  offset: number,
): { section: SectionKind; lineStart: number; inSubcomponent: boolean; subcomponentName?: string } {
  const lineStart = source.lastIndexOf("\n", Math.max(0, offset - 1)) + 1;
  let section: SectionKind = "top";
  let subcomponentName: string | undefined;
  let nestedSection: SectionKind | null = null;
  let nestedIndent = -1;

  let pos = 0;
  while (pos < lineStart) {
    const nl = source.indexOf("\n", pos);
    const end = nl === -1 ? source.length : nl;
    const raw = source.slice(pos, end).replace(/\r$/, "");
    const indent = raw.length - raw.trimStart().length;
    const trimmed = raw.trim();

    if (trimmed && !trimmed.startsWith("#")) {
      if (nestedIndent >= 0 && indent <= nestedIndent) {
        nestedSection = null;
        nestedIndent = -1;
      }
      if (indent === 0) {
        const m = trimmed.match(/^([a-z][a-z0-9-]*)/i);
        const kw = m?.[1]?.toLowerCase() ?? "";
        subcomponentName = undefined;
        if (kw === "imports" && trimmed.endsWith(":")) section = "imports";
        else if (kw === "params" && trimmed.endsWith(":")) section = "params";
        else if (kw === "derived" && trimmed.endsWith(":")) section = "derived";
        else if (kw === "legend" && trimmed.endsWith(":")) section = "legend";
        else if (kw === "notes" && trimmed.endsWith(":")) section = "notes";
        else if (kw === "slice") section = "slice";
        else if (kw === "subcomponent") {
          section = "subcomponent";
          const nameMatch = trimmed.match(/^subcomponent\s+"([^"]+)"/i);
          subcomponentName = nameMatch?.[1];
        } else if (kw === "build") section = "build";
        else if (["tier", "variant", "tags", ...ATTRIBUTES].includes(kw)) {
          section = "top";
        }
      } else if (section === "subcomponent") {
        if (/^params\s*:\s*$/i.test(trimmed)) {
          nestedSection = "params";
          nestedIndent = indent;
        } else if (/^derived\s*:\s*$/i.test(trimmed)) {
          nestedSection = "derived";
          nestedIndent = indent;
        } else if (/^legend\s*:\s*$/i.test(trimmed)) {
          nestedSection = "legend";
          nestedIndent = indent;
        } else if (/^slice(?:\s|\{|:)/i.test(trimmed) && trimmed.endsWith(":")) {
          nestedSection = "slice";
          nestedIndent = indent;
        }
      } else if (
        section === "build" &&
        /^slice(?:\s|\{|:)/i.test(trimmed) &&
        trimmed.endsWith(":")
      ) {
        nestedSection = "slice";
        nestedIndent = indent;
      }
    }
    pos = nl === -1 ? source.length : nl + 1;
  }

  // Check if current line itself drops out of a nested section
  const curRaw = source.slice(lineStart, offset);
  const curIndent = curRaw.length - curRaw.trimStart().length;
  if (nestedSection && nestedIndent >= 0 && curIndent > nestedIndent) {
    return {
      section: nestedSection,
      lineStart,
      inSubcomponent: section === "subcomponent",
      subcomponentName,
    };
  }
  return {
    section,
    lineStart,
    inSubcomponent: section === "subcomponent",
    subcomponentName,
  };
}

function findActiveSubcomponent(
  doc: DocumentNode | undefined,
  name: string | undefined,
): SubcomponentNode | undefined {
  if (!doc || !name) return undefined;
  return doc.subcomponents.find((s) => s.name === name);
}

/** Resolve best-effort block ID for a legend entry (static or simple param default). */
function resolveLegendBlockId(
  entry: LegendEntryNode,
  sub: SubcomponentNode | undefined,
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
  sub: SubcomponentNode | undefined,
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
  sub: SubcomponentNode | undefined,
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
  sub: SubcomponentNode | undefined,
  includeBuiltins: boolean,
): CompletionItem[] {
  const seen = new Set<string>();
  const out: CompletionItem[] = [];
  const push = (label: string, detail: string) => {
    if (seen.has(label)) return;
    seen.add(label);
    out.push({ label, insertText: label, detail, kind: "variable" });
  };
  for (const p of sub?.params ?? []) push(p.name, "subcomponent param");
  for (const d of sub?.derived ?? []) push(d.name, "subcomponent derived");
  for (const p of doc?.params ?? []) push(p.name, "param");
  for (const d of doc?.derived ?? []) push(d.name, "derived");
  if (includeBuiltins) {
    for (const builtin of [
      "size-x",
      "size-y",
      "size-z",
      "repeat-index",
      "repeat-index-x",
      "repeat-index-y",
      "repeat-index-z",
    ]) {
      push(builtin, "built-in");
    }
  }
  return out;
}

/** The imports that an `insert` can name, each with its parts: `fan`, `fan.inner-loop`. */
const importItems = (ctx: CompletionContext, write: (name: string) => string): CompletionItem[] =>
  (ctx.doc?.imports ?? []).flatMap(({ alias, path }) => [
    { label: alias, insertText: write(alias), detail: `import ${path}`, kind: "variable" as const },
    ...(ctx.resolveLibraryParts?.(path) ?? []).map(({ name, kind }) => ({
      label: `${alias}.${name}`,
      insertText: write(`${alias}.${name}`),
      detail: `${kind} of ${path}`,
      kind: "component" as const,
    })),
  ]);

function rankAndFilter(items: CompletionItem[], prefix: string, limit = 30): CompletionItem[] {
  const q = prefix.toLowerCase();
  if (!q) return items.slice(0, limit);
  const starts: CompletionItem[] = [];
  const contains: CompletionItem[] = [];
  for (const item of items) {
    const hay = item.label.toLowerCase();
    const detail = (item.detail ?? "").toLowerCase();
    if (hay.startsWith(q)) starts.push(item);
    else if (hay.includes(q) || detail.includes(q)) contains.push(item);
  }
  return [...starts, ...contains].slice(0, limit);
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
        detail: vals.slice(0, 4).join(" | "),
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
  const { section, lineStart, inSubcomponent, subcomponentName } = detectSectionAt(source, offset);
  const activeSub = findActiveSubcomponent(ctx.doc, subcomponentName);
  const lineBefore = source.slice(lineStart, offset);
  const indent = lineBefore.length - lineBefore.trimStart().length;
  const trimmedBefore = lineBefore.trimStart();
  const explicit = Boolean(ctx.explicit);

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
  const lastOpenBrace = lineBefore.lastIndexOf("{");
  const lastCloseBrace = lineBefore.lastIndexOf("}");
  if (lastOpenBrace > lastCloseBrace && !(section === "slice" && trimmedBefore.startsWith("|"))) {
    const insideBrace = lineBefore.slice(lastOpenBrace + 1);

    // Check if inside `params: { ... }` on an insert line
    const nestedParamsMatch = lineBefore.match(
      /insert\s+(?:"([^"]+)"|([a-z_][a-z0-9_-]*)).*params:\s*\{\s*(?:[^}]*,\s*)?([a-z0-9_-]*)$/i,
    );
    if (nestedParamsMatch) {
      const rawTarget = nestedParamsMatch[1] ?? nestedParamsMatch[2] ?? "";
      const localSub = ctx.doc?.subcomponents.find((s) => s.name === rawTarget);
      let paramNames: string[] = [];
      const imported = ctx.doc && importedPart(ctx.doc, rawTarget);
      if (localSub?.params?.length) {
        paramNames = localSub.params.map((p) => p.name);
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
          detail: localSub || imported ? "subcomponent param" : "component param",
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
    const braceExprWord = insideBrace.match(/(?::\s*|[?([,+*/%-]\s+)([a-z_][a-z0-9_-]*)$/i);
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
    const keyMatch = insideBrace.match(/(?:^|,)\s*([a-z-]*)$/i);
    if (keyMatch && (explicit || keyMatch[1]!.length >= 1)) {
      const q = keyMatch[1]!;
      const pool =
        section === "params"
          ? PARAM_OPTION_KEYS
          : /^\s*slice\b/i.test(lineBefore)
            ? SLICE_OPTION_KEYS
            : /^\s*(?:subcomponent|build)\b/i.test(lineBefore)
              ? CONTAINER_OPTION_KEYS
              : INSERT_OPTION_KEYS;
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
  if (section === "derived" || section === "params" || section === "notes") {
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
