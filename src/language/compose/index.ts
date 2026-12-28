import type { Cell, Note } from "../cell";
import {
  definedParts,
  importedPart,
  needsPlane,
  partsOf,
  type ComposeItemNode,
  type Diagnostic,
  type DocumentNode,
  type ExprNode,
  type InsertNode,
  type OptionsBagNode,
  type OverlapMode,
  type OverlapPolicy,
  type ShapeNode,
  type ShapeStepNode,
  type SignedAxis,
  type SliceNode,
  type Span,
  type SubcomponentNode,
} from "../ast";
import { EvalError, describeValue, evalExpr, type EvalEnv, type Value } from "../expr";
import { isReadyMade, READY_MADE } from "../outlines";
import { BLOCK_ALIASES } from "../parser";
import { unknownKeys } from "../options";
import { evalInventoryObject, interpolateToken, parseCellToken } from "./cells";
import {
  advanceStack,
  getOpt,
  placeOnStack,
  readFlips,
  readFlag,
  readOverlapMode,
  readOverlapPolicy,
  readPlane,
  readRotate,
  readSignedAxis,
  readVec3,
} from "./options";
import {
  dimensionIndices,
  expandRepeatOffsets,
  mergeVolumeInto,
  parseRepeatDims,
  repeatAxes,
} from "./repeat";
import {
  cornerProblem,
  drawSteps,
  readyMadeDrawing,
  spreadOut,
  type Drawing,
  type OwnDrawing,
} from "./shapes";
import { applyTransforms } from "./transforms";
import {
  MAX_BLOCKS,
  MAX_INSERTS,
  keyOf,
  shiftAabb,
  unionAabbs,
  withInteractive,
  withProvenance,
  type AABB,
  type ComposeOptions,
  type ComposedScene,
  type PlacedCell,
  type PlacedInstance,
  type ResolvedParam,
  type ScenePart,
  type Vec,
  type Volume,
  type VolumeCell,
} from "./types";

export type {
  AABB,
  CellProvenance,
  ComposeOptions,
  ComposedScene,
  PlacedCell,
  PlacedInstance,
  ResolvedParam,
  ScenePart,
  Vec,
} from "./types";
export { PART_SEPARATOR } from "./types";

/** The labels of a slice and a shape that are written in place, without a name. */
const INLINE_SLICE = "slice";
const INLINE_SHAPE = "shape";

/** What an outline is shown in when there is nothing else to see. */
const SAMPLE: Cell = {
  id: "white_concrete",
  dir: "",
  setting: "",
  notes: [],
  token: "white_concrete",
  sample: true,
};

const useOutline = (name: string) =>
  `Draw it in a shape to give it blocks: draw "${name}" { block: smooth_stone }.`;

/** The message of a mistake, which starts with its line. */
const withLine = ({ message, span }: Diagnostic) =>
  !span || message.startsWith("Line ")
    ? message
    : `Line ${span.line}: ${message.replace(/^[A-Z](?=[a-z ])/, (first) => first.toLowerCase())}`;

const emptyVolume = (): Volume => ({
  size: [1, 1, 1],
  cells: new Map(),
  boxes: [],
  notes: new Map(),
  legend: new Map(),
  instances: [],
});

/** Copies of a part can differ by their params, so this has the parts of either. */
function joinParts(a: ScenePart[] = [], b: ScenePart[] = []): ScenePart[] {
  const other = new Map(b.map((part) => [part.key, part]));
  const joined = a.map((part) => {
    const same = other.get(part.key);
    other.delete(part.key);
    return same ? { ...part, children: joinParts(part.children, same.children) } : part;
  });
  return [...joined, ...other.values()];
}

export function composeDocument(doc: DocumentNode, opts: ComposeOptions = {}): ComposedScene {
  const isBlock = opts.isBlock ?? (() => true);
  const isItem = opts.isItem ?? (() => true);
  const canWaterlog = opts.canWaterlog ?? (() => true);
  const errors: Diagnostic[] = [...doc.errors];
  const warnings: Diagnostic[] = [...doc.warnings];
  let instanceCounter = 0;
  let insertCount = 0;
  /** Where the names are of parts that are shown without being placed by a `build:`. */
  const shownParts = new Set<Span>();
  const reportOnce = (message: string, span: Span) => {
    if (!errors.some((e) => e.message === message)) errors.push({ message, span });
  };
  /** Counts another insert or drawn shape. There can be too many when each has several of the one before. */
  const isOneTooMany = (span: Span) => {
    if (++insertCount <= MAX_INSERTS) return false;
    reportOnce(`There are more than ${MAX_INSERTS} inserts and shapes in all.`, span);
    return true;
  };

  /** Runs what reads another schematic. Mistakes in there are shown at the insert, at `span`. */
  const inSchematic = <T>(path: string, extDoc: DocumentNode, span: Span, run: () => T): T => {
    const lists = [errors, warnings].map((list) => ({ list, from: list.length }));
    errors.push(...extDoc.errors.slice(0, 1));
    const result = run();
    for (const { list, from } of lists)
      for (const found of list.splice(from)) {
        const isHere = found.span?.line === span.line && found.span.end === span.end;
        const line = withLine(found).replace(/^Line /, "line ");
        const message = isHere ? found.message : `Line ${span.line}: in "${path}", ${line}`;
        if (!list.some((d) => d.message === message)) list.push({ message, span });
      }
    return result;
  };

  const composeInternal = (
    curDoc: DocumentNode,
    paramOverrides: Record<string, Value>,
    activeStack: Set<string>,
    docKey: string,
    isRoot: boolean,
    /** Composes only this subcomponent or named slice, placed by the insert at `span`. */
    only?: {
      part: string;
      params: Record<string, Value>;
      span: Span;
      /** Is it for a shape that draws it, instead of to be placed? */
      toDraw?: boolean;
    },
  ): {
    volume: Volume;
    resolvedParams: ResolvedParam[];
    derived: Record<string, Value>;
    drawing?: Drawing | null;
  } => {
    interface ScopeState {
      vars: Record<string, Value>;
      innerVars: Record<string, Value>;
      outerVars?: Record<string, Value>;
      varDeclSpan: Map<string, Span>;
      innerVarDeclSpan: Map<string, Span>;
      outerVarDeclSpan?: Map<string, Span>;
      legend: Map<string, string>;
      legendDeclSpan: Map<string, Span>;
      blockToSymbol: Map<string, string>;
      /** Each named slice, with the scope it was written in. */
      slices: Map<string, { node: SliceNode; home: ScopeState }>;
    }

    const rootVars: Record<string, Value> = {};
    const rootVarDeclSpan = new Map<string, Span>();
    const rootLegend = new Map<string, string>();
    const rootLegendDeclSpan = new Map<string, Span>();
    const rootBlockToSymbol = new Map<string, string>();
    const rootSlices = new Map<string, { node: SliceNode; home: ScopeState }>();

    const rootScope: ScopeState = {
      vars: rootVars,
      innerVars: rootVars,
      outerVars: undefined,
      varDeclSpan: rootVarDeclSpan,
      innerVarDeclSpan: rootVarDeclSpan,
      outerVarDeclSpan: undefined,
      legend: rootLegend,
      legendDeclSpan: rootLegendDeclSpan,
      blockToSymbol: rootBlockToSymbol,
      slices: rootSlices,
    };
    for (const s of curDoc.slices) {
      if (s.name) rootSlices.set(s.name, { node: s, home: rootScope });
    }
    let scope = rootScope;

    const filterVarsBefore = (
      vars: Record<string, Value> | undefined,
      declSpans: Map<string, Span> | undefined,
      beforeOffset: number | undefined,
    ): Record<string, Value> | undefined => {
      if (!vars || beforeOffset === undefined || !declSpans) return vars;
      const out: Record<string, Value> = {};
      for (const [k, v] of Object.entries(vars)) {
        const sp = declSpans.get(k);
        if (!sp || sp.start < beforeOffset) out[k] = v;
      }
      return out;
    };

    const currentEnv = (extra?: Record<string, Value>, beforeOffset?: number): EvalEnv => {
      const baseVars = filterVarsBefore(scope.vars, scope.varDeclSpan, beforeOffset) ?? scope.vars;
      const baseInner =
        filterVarsBefore(scope.innerVars, scope.innerVarDeclSpan, beforeOffset) ?? scope.innerVars;
      const baseOuter = filterVarsBefore(scope.outerVars, scope.outerVarDeclSpan, beforeOffset);
      return {
        vars: extra ? { ...baseVars, ...extra } : baseVars,
        innerVars: extra ? { ...baseInner, ...extra } : baseInner,
        outerVars: baseOuter,
        isBlock,
        aliases: BLOCK_ALIASES,
      };
    };

    const pushEvalError = (e: EvalError, beforeOffset?: number) => {
      if (beforeOffset !== undefined) {
        const m = e.message.match(/^Unknown (?:(inner|outer) )?variable "([^"]+)"/);
        if (m) {
          const qualifier = m[1];
          const name = m[2];
          const spanMap =
            qualifier === "inner"
              ? scope.innerVarDeclSpan
              : qualifier === "outer"
                ? scope.outerVarDeclSpan
                : scope.varDeclSpan;
          const decl = spanMap?.get(name);
          if (decl && decl.start >= beforeOffset) {
            errors.push({
              message: `Line ${e.span.line}: "${name}" is used before it is declared (line ${decl.line}).`,
              span: e.span,
            });
            return;
          }
        }
      }
      errors.push({ message: e.message, span: e.span });
    };

    const evalLegendEntry = (
      l: DocumentNode["legend"][number],
      targetLegend: Map<string, string>,
      targetLegendDeclSpan: Map<string, Span>,
      targetBlockToSymbol: Map<string, string>,
    ) => {
      targetLegendDeclSpan.set(l.symbol, l.span);
      if (!l.expr) {
        targetLegend.set(l.symbol, l.blockId);
        if (!targetBlockToSymbol.has(l.blockId)) targetBlockToSymbol.set(l.blockId, l.symbol);
        return;
      }
      const env = currentEnv(undefined, l.span.start);
      try {
        const isStaticGlobal =
          (l.expr.kind === "ident" && !Object.hasOwn(env.vars, l.expr.name)) ||
          (l.expr.kind === "scoped-ident" && l.expr.scope === "global");
        const value = evalExpr(l.expr, env);
        const rawId = typeof value === "string" ? value.replace(/^minecraft:/, "") : "";
        const id = BLOCK_ALIASES[rawId] ?? rawId;
        if (id && isBlock(id)) {
          targetLegend.set(l.symbol, id);
          if (isStaticGlobal && !targetBlockToSymbol.has(id)) {
            targetBlockToSymbol.set(id, l.symbol);
          }
        } else {
          errors.push({
            message: `Line ${l.span.line}: "${l.symbol}" must evaluate to a Minecraft block id, not ${describeValue(value)}.`,
            span: l.blockIdSpan,
          });
        }
      } catch (e) {
        if (e instanceof EvalError) {
          const decl = l.expr.kind === "ident" ? scope.varDeclSpan.get(l.expr.name) : undefined;
          if (l.expr.kind === "ident" && decl && decl.start >= l.span.start) {
            errors.push({
              message: `Line ${l.span.line}: "${l.expr.name}" is used before it is declared (line ${decl.line}).`,
              span: e.span,
            });
          } else {
            const msg =
              l.expr.kind === "ident"
                ? `Line ${l.span.line}: "${l.expr.name}" is not a Minecraft block id or variable.`
                : e.message;
            errors.push({ message: msg, span: e.span });
          }
        }
      }
    };

    const clampParam = (
      p: { name: string; span: Span },
      value: Value,
      min: number | undefined,
      max: number | undefined,
    ): Value => {
      if (typeof value !== "number") return value;
      const warn = (message: string) => {
        if (!warnings.some((w) => w.message === message && w.span?.start === p.span.start)) {
          warnings.push({ message, span: p.span });
        }
      };
      let out = value;
      if (min !== undefined && out < min) {
        warn(`Parameter "${p.name}" (${out}) is below min (${min}); clamped to ${min}.`);
        out = min;
      }
      if (max !== undefined && out > max) {
        warn(`Parameter "${p.name}" (${out}) exceeds max (${max}); clamped to ${max}.`);
        out = max;
      }
      return out;
    };

    const resolvedParams: ResolvedParam[] = [];
    const importPaths = new Map<string, string>();
    const derived: Record<string, Value> = {};

    // Pre-record all root declaration spans so forward references produce clear error messages.
    for (const imp of curDoc.imports) rootVarDeclSpan.set(imp.alias, imp.span);
    for (const p of curDoc.params) rootVarDeclSpan.set(p.name, p.span);
    for (const d of curDoc.derived) rootVarDeclSpan.set(d.name, d.span);
    for (const l of curDoc.legend) rootLegendDeclSpan.set(l.symbol, l.span);

    // 1. Evaluate root declarations (imports, params, derived, legend) strictly in source order
    // so declare-before-use is enforced even when sections are out of order.
    type RootDecl =
      | { kind: "import"; node: DocumentNode["imports"][number] }
      | { kind: "param"; node: DocumentNode["params"][number] }
      | { kind: "derived"; node: DocumentNode["derived"][number] }
      | { kind: "legend"; node: DocumentNode["legend"][number] };

    const rootDecls: RootDecl[] = [
      ...curDoc.imports.map((node) => ({ kind: "import" as const, node })),
      ...curDoc.params.map((node) => ({ kind: "param" as const, node })),
      ...curDoc.derived.map((node) => ({ kind: "derived" as const, node })),
      ...curDoc.legend.map((node) => ({ kind: "legend" as const, node })),
    ];
    rootDecls.sort((a, b) => a.node.span.start - b.node.span.start);

    for (const decl of rootDecls) {
      if (decl.kind === "import") {
        const imp = decl.node;
        rootVars[imp.alias] = imp.path;
        importPaths.set(imp.alias, imp.path);
      } else if (decl.kind === "param") {
        const p = decl.node;
        let defVal: Value = 0;
        try {
          defVal = evalExpr(p.defaultValue, currentEnv(undefined, p.span.start));
        } catch (e) {
          if (e instanceof EvalError) pushEvalError(e, p.span.start);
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
            const v = evalExpr(minExpr, currentEnv(undefined, p.span.start));
            if (typeof v === "number") min = v;
          }
          if (maxExpr) {
            const v = evalExpr(maxExpr, currentEnv(undefined, p.span.start));
            if (typeof v === "number") max = v;
          }
          if (stepExpr) {
            const v = evalExpr(stepExpr, currentEnv(undefined, p.span.start));
            if (typeof v === "number") step = v;
          }
          if (optsExpr) {
            const v = evalExpr(optsExpr, currentEnv(undefined, p.span.start));
            if (Array.isArray(v)) options = v;
          }
        } catch (e) {
          if (e instanceof EvalError) pushEvalError(e, p.span.start);
        }

        let value = Object.hasOwn(paramOverrides, p.name) ? paramOverrides[p.name] : defVal;
        value = clampParam(p, value, min, max);

        rootVars[p.name] = value;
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
      } else if (decl.kind === "derived") {
        const d = decl.node;
        try {
          const val = evalExpr(d.expr, currentEnv(undefined, d.span.start));
          rootVars[d.name] = val;
          derived[d.name] = val;
        } catch (e) {
          if (e instanceof EvalError) pushEvalError(e, d.span.start);
        }
      } else {
        evalLegendEntry(decl.node, rootLegend, rootLegendDeclSpan, rootBlockToSymbol);
      }
    }

    // 2. Notes live at the bottom like footnotes, but are read where they are used: in a subcomponent
    // they see its parameters, so that each copy can have an inventory of its own.
    const noteNodes = new Map(curDoc.notes.map((n) => [n.number, n]));
    /** Each note as it was first read, which keeps its number. */
    const docNotes = new Map<number, Note>();
    const otherNotes = new Map<string, Note>();
    const reportedNotes = new Set<string>();
    const readNote = (
      number: number,
      reports = (_problem: Diagnostic) => true,
    ): Note | undefined => {
      const node = noteNodes.get(number);
      if (!node) return undefined;
      const problems: Diagnostic[] = [];
      const inventory =
        node.inventoryExpr &&
        evalInventoryObject(node.inventoryExpr, currentEnv(), isItem, problems);
      for (const problem of problems) {
        const key = `${problem.span?.start}:${problem.message}`;
        if (!reportedNotes.has(key) && reports(problem)) errors.push(problem);
        reportedNotes.add(key);
      }
      const note: Note = { text: node.text, inventory };
      const first = docNotes.get(number);
      if (!first) docNotes.set(number, note);
      if (!first || JSON.stringify(first) === JSON.stringify(note)) return first ?? note;
      const key = `${number}:${JSON.stringify(note)}`;
      if (!otherNotes.has(key)) otherNotes.set(key, { ...note, first });
      return otherNotes.get(key);
    };

    // 3. Build a Volume from a SliceNode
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
      const sliceLegend = new Map<string, string>();
      for (const [sym, bid] of scope.legend) {
        const decl = scope.legendDeclSpan.get(sym);
        if (!decl || decl.start < slice.span.start) {
          sliceLegend.set(sym, bid);
        }
      }
      const env = currentEnv(undefined, slice.span.start);
      const interactive = readFlag(slice.options, "interactive", env, errors);

      slice.layers.forEach((layer, k) => {
        const layerRows = layer.length;
        layer.forEach((row, r) => {
          row.cells.forEach((tok, c) => {
            const expandedToken = interpolateToken(tok.raw, env, tok.span, errors);
            // Reject legend symbols declared below this slice.
            if (expandedToken !== ".") {
              const parts = expandedToken.split("+");
              let forwardSym: { sym: string; decl: Span } | null = null;
              for (const part of parts) {
                const sym = part.split("[")[0]?.split(":")[0] ?? "";
                if (sym && !sliceLegend.has(sym)) {
                  const decl = scope.legendDeclSpan.get(sym);
                  if (decl && decl.start >= slice.span.start) {
                    forwardSym = { sym, decl };
                    break;
                  }
                }
              }
              if (forwardSym) {
                errors.push({
                  message: `Line ${tok.span.line}: symbol "${forwardSym.sym}" is used before it is declared in legend: (line ${forwardSym.decl.line}).`,
                  span: tok.span,
                });
                return;
              }
            }
            const cell = parseCellToken(
              expandedToken,
              tok.notes,
              sliceLegend,
              isBlock,
              isItem,
              tok.span,
              errors,
              canWaterlog,
              false,
            );
            if (!cell) return;
            if (interactive !== undefined) cell.interactive = interactive;
            for (const noteNum of cell.notes) {
              const note = usedNotes.get(noteNum) ?? readNote(noteNum);
              if (note) usedNotes.set(noteNum, note);
              else {
                warnings.push({
                  message: `Line ${tok.span.line}: note ${noteNum} has no entry under notes:.`,
                  span: tok.span,
                });
              }
            }
            const sym = scope.blockToSymbol.get(cell.id) ?? cell.id;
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
              primarySlice: true,
              instanceId,
              provenance: isRoot
                ? {
                    cellSpan: tok.span,
                    rowSpan: row.span,
                    sliceSpan: slice.span,
                    sliceName: slice.name,
                    legendSymbol: sliceLegend.has(rawHead) ? rawHead : undefined,
                    legendStart: sliceLegend.has(rawHead)
                      ? scope.legendDeclSpan.get(rawHead)?.start
                      : undefined,
                  }
                : undefined,
            });
          });
        });
      });

      // A note that is in several layers gets its badge in the last of those.
      const depthAxis = plane === "xy" ? 2 : plane === "xz" ? 1 : 0;
      const lastLayer = new Map<number, number>();
      for (const { pos, cell } of cells.values())
        for (const note of cell.notes)
          lastLayer.set(note, Math.max(pos[depthAxis], lastLayer.get(note) ?? 0));
      for (const placed of cells.values())
        placed.primarySlice = placed.cell.notes.some(
          (note) => lastLayer.get(note) === placed.pos[depthAxis],
        );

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

    // Index top-level subcomponents
    const subMap = new Map<string, SubcomponentNode>();
    for (const sub of curDoc.subcomponents) {
      subMap.set(sub.name, sub);
    }

    const activeLocalSubs = new Set<string>();

    /** What an insert is called in the list of parts: as written, so by its alias if it has one. */
    const partLabel = ({ target }: InsertNode, name: string) =>
      target.kind === "ident" && importPaths.has(target.name)
        ? target.name
        : (curDoc.imports.find((i) => i.path === name)?.alias ??
          name.split("/").slice(-2).join("/"));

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
      const parts: ScenePart[] = [];
      const addPart = (label: string, copies = 1, children: ScenePart[] = []) => {
        const same = parts.filter((p) => p.label === label).length;
        const key = same ? `${label}#${same + 1}` : label;
        // A single slice or shape without a name says nothing about the part that it is all of.
        const all =
          children.length === 1 && [INLINE_SLICE, INLINE_SHAPE].includes(children[0]!.label);
        parts.push({ key, label, copies, children: all ? [] : children });
        return key;
      };
      let stackCursor = 0;

      const allocateNotes = (
        srcNotes: Map<number, Note>,
        into = mergedNotes,
      ): Map<number, number> => {
        const remap = new Map<number, number>();
        for (const [localNum, note] of srcNotes) {
          // This document's own notes keep their numbers.
          let assigned = docNotes.get(localNum) === note ? localNum : undefined;
          // Others share a number when identical, and otherwise take a free one.
          if (assigned === undefined) {
            const serialized = JSON.stringify(note);
            for (const [existingNum, existingNote] of into) {
              if (JSON.stringify(existingNote) === serialized) {
                assigned = existingNum;
                break;
              }
            }
          }
          if (assigned === undefined) {
            const taken = (n: number) => into.has(n) || noteNodes.has(n);
            assigned = localNum;
            if (taken(assigned)) for (assigned = 1; taken(assigned); assigned++);
          }
          into.set(assigned, note);
          remap.set(localNum, assigned);
        }
        return remap;
      };

      const ids = items.map(() => (trackInstances ? `inst_${++instanceCounter}` : ""));

      for (const [itemIndex, item] of items.entries()) {
        const instId = ids[itemIndex];

        if (item.kind !== "insert") {
          const label = item.kind === "slice" ? INLINE_SLICE : INLINE_SHAPE;
          const sliceVol =
            item.kind === "slice"
              ? buildSliceVolume(item, instId)
              : buildShapeVolume(
                  item,
                  instId,
                  scope,
                  { target: label, params: {}, span: item.span },
                  shownParts.has(item.span),
                );
          if (!sliceVol) continue;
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
            basePos = readVec3(atExpr, currentEnv(undefined, item.span.start), "at", errors) ?? [
              0, 0, 0,
            ];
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
            label,
            itemPolicy,
            itemMode,
            true,
            trackInstances ? instId : undefined,
            remap,
            item.span,
            errors,
            addPart(label),
          );
          if (trackInstances) {
            instances.push({
              id: instId,
              target: `(inline ${label})`,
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
        const insEnv = currentEnv(undefined, ins.span.start);
        let targetName: string;
        try {
          const tv = evalExpr(ins.target, insEnv);
          if (typeof tv !== "string" || !tv) {
            errors.push({
              message: `Line ${ins.span.line}: insert target must evaluate to a non-empty string.`,
              span: ins.target.span,
            });
            continue;
          }
          targetName = tv;
        } catch (e) {
          const name = ins.target.kind === "ident" ? ins.target.name : "";
          const kind = scope.slices.has(name)
            ? "slice"
            : partsOf(curDoc).find((part) => part.name === name)?.kind;
          if (kind)
            errors.push({
              message: `Line ${ins.span.line}: a ${kind} is written in quotes: insert "${name}".`,
              span: ins.target.span,
            });
          else if (e instanceof EvalError) pushEvalError(e, ins.span.start);
          continue;
        }

        // Resolve optional `params: { ... }` passed to the target. They are read again for each
        // repeated copy, with `repeat-index-x` / `repeat-index-y` / `repeat-index-z` always
        // available (`0` on non-repeating axes) plus `repeat-index` on <= 1 repeat axis.
        const paramsExpr = getOpt(ins.options, "params");
        if (paramsExpr && paramsExpr.kind !== "object") {
          errors.push({
            message: 'insert "params" must be an object like params: { delay: 120 }.',
            span: paramsExpr.span,
          });
        }
        const reported = new Set<string>();
        let axes = repeatAxes(ins.options, stackAxis);
        const perAxis = axes.length > 1;
        const readParams = (copy: number, indices: number[] = []) => {
          const values: Record<string, Value> = {};
          if (paramsExpr?.kind !== "object") return values;
          const extra: Record<string, Value> = {
            "repeat-index-x": 0,
            "repeat-index-y": 0,
            "repeat-index-z": 0,
          };
          axes.forEach((a, d) => {
            if (a) extra[`repeat-index-${a}`] = indices[d] ?? 0;
          });
          if (!perAxis) {
            extra["repeat-index"] = copy;
          }
          const copyEnv = currentEnv(extra, ins.span.start);
          for (const entry of paramsExpr.entries) {
            try {
              values[entry.key] = evalExpr(entry.value, copyEnv);
            } catch (e) {
              const key = e instanceof EvalError ? `${e.span.start}:${e.message}` : "";
              if (e instanceof EvalError && !reported.has(key)) {
                reported.add(key);
                if (perAxis && e.message.startsWith('Unknown variable "repeat-index"')) {
                  const axisNames = axes.flatMap((a) => (a ? [`repeat-index-${a}`] : []));
                  const instead = axisNames.length ? `; use ${axisNames.join(" or ")}` : "";
                  errors.push({
                    message: `Line ${e.span.line}: "repeat-index" is not available when repeating on more than one axis${instead}.`,
                    span: e.span,
                  });
                } else {
                  pushEvalError(e, ins.span.start);
                }
              }
            }
          }
          return values;
        };

        const importAlias =
          isRoot && ins.target.kind === "ident" && importPaths.has(ins.target.name)
            ? ins.target.name
            : isRoot
              ? (
                  importedPart(curDoc, targetName)?.from ??
                  curDoc.imports.find((u) => u.path === targetName || u.alias === targetName)
                )?.alias
              : undefined;
        const rotateDeg = readRotate(getOpt(ins.options, "rotate"), insEnv, errors);
        const flips = readFlips(getOpt(ins.options, "flip"), errors);

        // Resolve target volume (1. local slice, 2. local subcomponent, 3. part of an import,
        // 4. library schematic, 5. implicit 1x1x1 block) and apply transforms (rotate then flip), once per set of params.
        const variants = new Map<string, Volume | null>();
        const interactive = readFlag(ins.options, "interactive", insEnv, errors);
        let isAir = false;
        const volumeFor = (params: Record<string, Value>): Volume | null => {
          const key = JSON.stringify(params);
          let volume = variants.get(key);
          if (volume === undefined) {
            const target = resolveTarget(targetName, params, ins.span, instId);
            isAir = !!target?.isAir;
            const raw =
              target && interactive !== undefined ? withInteractive(target, interactive) : target;
            volume =
              raw &&
              applyTransforms(
                isRoot ? withProvenance(raw, { insertSpan: ins.span, importAlias }) : raw,
                rotateDeg,
                flips,
              );
            variants.set(key, volume);
          }
          return volume;
        };

        const childParamOverrides = readParams(0);
        const transformed = volumeFor(childParamOverrides);
        if (!transformed) continue;

        // Expand repeats
        const itemPolicy = readOverlapPolicy(getOpt(ins.options, "overlap"), defaultPolicy, errors);
        const itemMode = readOverlapMode(getOpt(ins.options, "overlap-mode"), defaultMode, errors);

        let repeatPolicy = itemPolicy;
        let repeatMode = itemMode;
        const repOverlapExpr = getOpt(ins.options, "repeat-overlap");
        if (repOverlapExpr) {
          if (repOverlapExpr.kind === "object") {
            const known = ["overlap", "overlap-mode", "mode"];
            errors.push(...unknownKeys("repeat-overlap", repOverlapExpr.entries, known));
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
        axes = repeatAxes(ins.options, implicitAxis);
        const dims = parseRepeatDims(ins.options, implicitAxis, transformed.size, insEnv, errors);
        const repeatOffsets = expandRepeatOffsets(dims, transformed.size, insEnv, ins.span, errors);
        if (repeatOffsets.length === 0) continue;
        const estimatedTotal = cells.size + transformed.cells.size * repeatOffsets.length;
        if (estimatedTotal > MAX_BLOCKS) {
          errors.push({
            message: `Line ${ins.span.line}: "${targetName}" would bring this to ${estimatedTotal} blocks, over the limit of ${MAX_BLOCKS}.`,
            span: ins.span,
          });
          continue;
        }

        // Assemble repeated copies into a local repeat volume first (checking `repeat-overlap`).
        const repCells = new Map<string, VolumeCell>();
        const repBoxes: Array<{ label: string; aabb: AABB }> = [];
        const repNotes = new Map<number, Note>();
        const lastCopy = new Map<number, number>();
        const noted: Array<[VolumeCell, number]> = [];
        const repLegend = new Map(transformed.legend);
        let repParts = transformed.parts;
        let exceededLimit = false;
        // Diagonal repeats can put many copies in one place, where the last one replaces the others.
        const lastAt =
          repeatPolicy === "replace" &&
          repeatMode === "bounding-box" &&
          !getOpt(ins.options, "params")
            ? new Map(repeatOffsets.map((offset, idx) => [keyOf(...offset), idx]))
            : undefined;
        for (let idx = 0; idx < repeatOffsets.length; idx++) {
          const off = repeatOffsets[idx]!;
          if (lastAt && lastAt.get(keyOf(...off)) !== idx) continue;
          const indices = dimensionIndices(
            idx,
            dims.map((d) => d.count),
          );
          const copy: Volume = (idx && volumeFor(readParams(idx, indices))) || transformed;
          if (cells.size + repCells.size + copy.cells.size > MAX_BLOCKS) {
            errors.push({
              message: `Line ${ins.span.line}: "${targetName}" exceeds the limit of ${MAX_BLOCKS} blocks.`,
              span: ins.span,
            });
            exceededLimit = true;
            break;
          }
          for (const [sym, bid] of copy.legend) repLegend.set(sym, bid);
          if (copy !== transformed) repParts = joinParts(repParts, copy.parts);
          const remap = allocateNotes(copy.notes, repNotes);
          mergeVolumeInto(
            repCells,
            repBoxes,
            copy,
            off,
            targetName,
            repeatPolicy,
            repeatMode,
            true,
            undefined,
            remap,
            ins.span,
            errors,
          );
          for (const number of remap.values()) lastCopy.set(number, idx);
          for (const { pos, cell } of copy.cells.values()) {
            if (!cell.notes.length) continue;
            const placed = repCells.get(keyOf(pos[0] + off[0], pos[1] + off[1], pos[2] + off[2]));
            if (placed) noted.push([placed, idx]);
          }
        }
        if (exceededLimit) continue;
        // A note that several copies have gets its badge in the last of those.
        for (const [placed, idx] of noted)
          placed.primarySlice &&= placed.cell.notes.some((note) => lastCopy.get(note) === idx);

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
          notes: repNotes,
          legend: repLegend,
          instances: transformed.instances,
        };

        // Compute placement position (`at:` or `stack:` cursor + optional `offset:`)
        let basePos: Vec = [0, 0, 0];
        if (atExpr) {
          basePos = readVec3(atExpr, insEnv, "at", errors) ?? [0, 0, 0];
        } else if (stackAxis) {
          basePos = placeOnStack(stackAxis, stackCursor, assembledVol.size);
          stackCursor = advanceStack(stackAxis, stackCursor, assembledVol.size);
          if (offsetExpr) {
            const extra = readVec3(offsetExpr, insEnv, "offset", errors);
            if (extra) {
              basePos = [basePos[0] + extra[0], basePos[1] + extra[1], basePos[2] + extra[2]];
            }
          }
        } else if (offsetExpr) {
          basePos = readVec3(offsetExpr, insEnv, "offset", errors) ?? [0, 0, 0];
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
          // Replacing with air can only be meant to clear, also where empty cells do not count.
          isAir && itemPolicy === "replace" ? "bounding-box" : itemMode,
          true,
          trackInstances ? instId : undefined,
          remap,
          ins.span,
          errors,
          addPart(partLabel(ins, targetName), repeatOffsets.length, repParts),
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
                item.kind !== "insert"
                  ? `(inline ${item.kind})`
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
          parts,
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
        parts,
      };
    };

    /** What a part was named by, and the params that it was given there. */
    interface Given {
      target: string;
      params: Record<string, Value>;
      span: Span;
    }
    const reportUnknown = ({ target, params, span }: Given, known: string[]) => {
      const has = known.length ? `it has ${known.join(", ")}` : "it has none";
      for (const name of Object.keys(params)) {
        if (known.includes(name)) continue;
        reportOnce(`Line ${span.line}: "${target}" has no parameter "${name}" (${has}).`, span);
      }
    };

    // Scoping is lexical: a child sees the scope it was written in, not its caller's.
    const withChildScope = <T>(
      home: ScopeState,
      sub: Pick<SubcomponentNode, "params" | "derived" | "legend" | "slices"> | null,
      given: Given,
      compose: () => T,
    ): T => {
      const callerScope = scope;
      const innerVars: Record<string, Value> = {};
      const innerVarDeclSpan = new Map<string, Span>();
      const childVars: Record<string, Value> = { ...home.vars };
      const childVarDeclSpan = new Map(home.varDeclSpan);
      const childLegend = new Map(home.legend);
      const childLegendDeclSpan = new Map(home.legendDeclSpan);
      const childBlockToSymbol = new Map(home.blockToSymbol);
      const childSlices = new Map(home.slices);

      scope = {
        vars: childVars,
        innerVars,
        outerVars: home.vars,
        varDeclSpan: childVarDeclSpan,
        innerVarDeclSpan,
        outerVarDeclSpan: home.varDeclSpan,
        legend: childLegend,
        legendDeclSpan: childLegendDeclSpan,
        blockToSymbol: childBlockToSymbol,
        slices: childSlices,
      };

      try {
        if (sub) {
          const declaredParams = new Set<string>();
          for (const p of sub.params ?? []) {
            declaredParams.add(p.name);
            innerVarDeclSpan.set(p.name, p.span);
            childVarDeclSpan.set(p.name, p.span);
          }
          for (const d of sub.derived ?? []) {
            innerVarDeclSpan.set(d.name, d.span);
            childVarDeclSpan.set(d.name, d.span);
          }
          for (const l of sub.legend ?? []) {
            childLegendDeclSpan.set(l.symbol, l.span);
          }
          reportUnknown(given, [...declaredParams]);

          // Evaluate subcomponent declarations (params, derived, legend) in source order.
          type SubDecl =
            | { kind: "param"; node: NonNullable<SubcomponentNode["params"]>[number] }
            | { kind: "derived"; node: NonNullable<SubcomponentNode["derived"]>[number] }
            | { kind: "legend"; node: NonNullable<SubcomponentNode["legend"]>[number] };
          const subDecls: SubDecl[] = [
            ...(sub.params ?? []).map((node) => ({ kind: "param" as const, node })),
            ...(sub.derived ?? []).map((node) => ({ kind: "derived" as const, node })),
            ...(sub.legend ?? []).map((node) => ({ kind: "legend" as const, node })),
          ];
          subDecls.sort((a, b) => a.node.span.start - b.node.span.start);

          for (const decl of subDecls) {
            if (decl.kind === "param") {
              const p = decl.node;
              let defVal: Value = 0;
              try {
                defVal = evalExpr(p.defaultValue, currentEnv(undefined, p.span.start));
              } catch (e) {
                if (e instanceof EvalError) pushEvalError(e, p.span.start);
              }
              const value = Object.hasOwn(given.params, p.name) ? given.params[p.name] : defVal;
              const limit = (key: "min" | "max"): number | undefined => {
                const expr = getOpt(p.options, key);
                if (!expr) return undefined;
                try {
                  const v = evalExpr(expr, currentEnv(undefined, p.span.start));
                  return typeof v === "number" ? v : undefined;
                } catch (e) {
                  if (e instanceof EvalError) pushEvalError(e, p.span.start);
                  return undefined;
                }
              };
              const val = clampParam(p, value, limit("min"), limit("max"));
              innerVars[p.name] = val;
              childVars[p.name] = val;
            } else if (decl.kind === "derived") {
              const d = decl.node;
              try {
                const val = evalExpr(d.expr, currentEnv(undefined, d.span.start));
                innerVars[d.name] = val;
                childVars[d.name] = val;
              } catch (e) {
                if (e instanceof EvalError) pushEvalError(e, d.span.start);
              }
            } else {
              evalLegendEntry(decl.node, childLegend, childLegendDeclSpan, childBlockToSymbol);
            }
          }

          for (const s of sub.slices ?? []) {
            if (s.name) childSlices.set(s.name, { node: s, home: scope });
          }
        } else {
          // A slice declares nothing, so it can only be given names it can already see.
          reportUnknown(given, Object.keys(home.vars));
          for (const [k, v] of Object.entries(given.params)) {
            innerVars[k] = v;
            childVars[k] = v;
          }
        }

        return compose();
      } finally {
        scope = callerScope;
      }
    };

    const activeShapes = new Set<ShapeNode>();

    /** What shapes looked like with the params they were given. */
    const drawings = new Map<string, Drawing | null>();

    /** A shape by its name: one of this document, of an import, or a ready-made one. */
    const resolveDrawing = (
      name: string,
      params: Record<string, Value>,
      span: Span,
    ): Drawing | null => {
      const given = { target: name, params, span };
      const shape = curDoc.shapes.find((s) => s.name === name);
      if (shape) {
        if (activeShapes.has(shape) || shape.span.start >= span.start) {
          reportOnce(
            activeShapes.has(shape)
              ? `Line ${span.line}: shape "${name}" cannot draw itself.`
              : `Line ${span.line}: shape "${name}" is used before it is declared (line ${shape.span.line}).`,
            span,
          );
          return null;
        }
      }
      // Often the same one is drawn many times. One with mistakes is not kept, as every use has to report them.
      const key = JSON.stringify([name, params]);
      const known = drawings.get(key);
      if (known !== undefined) return known;
      if (isOneTooMany(span)) return null;
      const before = errors.length;
      const drawing = shape ? drawShape(shape, rootScope, given) : otherDrawing(given);
      if (errors.length === before) drawings.set(key, drawing);
      return drawing;
    };

    /** A shape that is imported or ready-made. */
    const otherDrawing = ({ target: name, params, span }: Given): Drawing | null => {
      const imported = importedPart(curDoc, name);
      if (imported) {
        const found = findImported(imported, span, "shape");
        if (!found) return null;
        const { extDoc, path, stack } = found;
        const only = { part: imported.part, params, span, toDraw: true };
        return inSchematic(
          path,
          extDoc,
          span,
          () => composeInternal(extDoc, {}, stack, path, false, only).drawing ?? null,
        );
      }
      if (isReadyMade(name)) {
        reportUnknown({ target: name, params, span }, READY_MADE[name]!.params);
        return readyMadeDrawing(name, params, span, (message) => reportOnce(message, span));
      }
      const names = [
        ...curDoc.shapes.flatMap((s) => (s.name ? [s.name] : [])),
        ...Object.keys(READY_MADE),
      ];
      const isOther = scope.slices.has(name) || subMap.has(name);
      reportOnce(
        isOther
          ? `Line ${span.line}: "${name}" is not a shape, so it can only be placed with insert.`
          : curDoc.imports.some((i) => i.alias === name || i.path === name)
            ? `Line ${span.line}: name a shape of "${name}", as in draw "${name}.shape-name".`
            : `Line ${span.line}: unknown shape "${name}" (there are ${names.map((n) => `"${n}"`).join(", ")}).`,
        span,
      );
      return null;
    };

    /** Draws a shape with the params that it was given. */
    const drawShape = (
      shape: ShapeNode,
      home: ScopeState,
      given: Given,
    ): (OwnDrawing & { interactive?: boolean }) | null => {
      activeShapes.add(shape);
      // This stands before the names of the shape itself.
      const interactive = withChildScope(home, null, { ...given, params: {} }, () =>
        readFlag(shape.options, "interactive", currentEnv(undefined, shape.span.start), errors),
      );
      const drawing = withChildScope(home, shape, given, () => {
        const envAt = (step: ShapeStepNode) => currentEnv(undefined, step.span.start);
        const drawn = drawSteps(shape.steps, {
          envAt,
          drawingOf: (step, name) => {
            const params: Record<string, Value> = {};
            const node = getOpt(step.options, "params");
            if (node && node.kind !== "object")
              reportOnce(
                `Line ${node.span.line}: "params" must be an object like params: { width: 9 }.`,
                node.span,
              );
            else {
              const isOwn = curDoc.shapes.some((s) => s.name === name);
              const problem =
                node && isReadyMade(name) && !isOwn && cornerProblem(name, node.entries);
              if (problem) reportOnce(`Line ${node.span.line}: ${problem}`, node.span);
              for (const { key, value } of node?.entries ?? []) {
                try {
                  params[key] = evalExpr(value, envAt(step));
                } catch (e) {
                  if (!(e instanceof EvalError)) throw e;
                  pushEvalError(e, step.span.start);
                }
              }
            }
            return resolveDrawing(name, params, step.span);
          },
          cellOf: (written, { span }) => readBlockName(written, span),
          report: (message, { span }) => reportOnce(message, span),
          reportEval: (e, step) => {
            const { target } = step;
            const name =
              target.kind === "ident" && e.span.start === target.span.start && target.name;
            if (name && (isReadyMade(name) || curDoc.shapes.some((s) => s.name === name)))
              reportOnce(
                `Line ${e.span.line}: a shape is written in quotes: ${step.kind} "${name}".`,
                e.span,
              );
            else pushEvalError(e, step.span.start);
          },
        });
        return drawn && { ...drawn, interactive };
      });
      activeShapes.delete(shape);
      return drawing;
    };

    /** Reads the block of an insert or a shape, which is written as in a slice but by its full name. */
    const readBlockName = (written: string, span: Span) => {
      const symbol = legendSymbol(written);
      if (symbol) {
        reportOnce(`Line ${span.line}: ${symbol}`, span);
        return null;
      }
      return parseCellToken(
        written,
        [],
        new Map(),
        isBlock,
        isItem,
        span,
        errors,
        canWaterlog,
        true,
      );
    };

    /** What is wrong if this names a symbol of the legend, which only the cells of a slice can. */
    const legendSymbol = (written: string) => {
      const name = written.replace(/^minecraft:/, "").split(/[:[+]/)[0]!;
      const id = scope.legend.get(name);
      return id && !isBlock(BLOCK_ALIASES[name] ?? name)
        ? `"${name}" is a symbol of the legend, which is only for the cells of slices. Write "${id}" instead.`
        : undefined;
    };

    /**
     * Builds a Volume from a shape. One without blocks is only an outline, which is an error unless `asSample`
     * shows all that it covers.
     */
    const buildShapeVolume = (
      shape: ShapeNode,
      instanceId: string,
      home: ScopeState,
      given: Given,
      asSample = false,
    ): Volume | null => {
      const drawing = drawShape(shape, home, given);
      if (!drawing) return null;
      const { hasBlocks, interactive } = drawing;
      if (!hasBlocks && !asSample) {
        const it = shape.name ? `shape "${shape.name}"` : "this shape";
        reportOnce(
          `Line ${given.span.line}: ${it} is only an outline. ${useOutline(shape.name ?? "circle")}`,
          given.span,
        );
        return null;
      }
      const { width, height, cells: covered } = drawing.outline;
      const planeNode = getOpt(shape.options, "plane");
      if (hasBlocks && !planeNode) reportOnce(needsPlane(shape), shape.nameSpan ?? shape.span);
      const plane = readPlane(planeNode, errors);
      const blocks = drawing.blocks.filter(({ cell }) => cell.id !== "air");
      const place = (x: number, y: number): Vec =>
        plane === "xy" ? [x, y, 0] : plane === "xz" ? [x, 0, y] : [0, y, x];
      const count = hasBlocks ? blocks.length : covered.reduce((sum, is) => sum + is, 0);
      if (count > MAX_BLOCKS) {
        reportOnce(
          `Line ${given.span.line}: this shape has ${count} blocks, over the limit of ${MAX_BLOCKS}.`,
          given.span,
        );
        return null;
      }

      const cells = new Map<string, VolumeCell>();
      const legend = new Map<string, string>();
      const put = (x: number, y: number, cell: Cell, span: Span) => {
        const pos = place(x, y);
        cells.set(keyOf(...pos), {
          pos,
          cell: interactive === undefined ? cell : { ...cell, interactive },
          primarySlice: true,
          instanceId,
          provenance: isRoot
            ? { cellSpan: span, sliceSpan: shape.span, sliceName: shape.name }
            : undefined,
        });
      };
      if (!hasBlocks) {
        const span = shape.nameSpan ?? shape.span;
        covered.forEach((is, i) => {
          if (is) put(i % width, Math.floor(i / width), SAMPLE, span);
        });
      }
      for (const { x, y, cell, step } of blocks) {
        put(x, y, cell, step.span);
        legend.set(scope.blockToSymbol.get(cell.id) ?? cell.id, cell.id);
      }
      const size = place(width - 1, height - 1).map((most) => most + 1) as Vec;
      const aabb: AABB = { min: [0, 0, 0], max: place(width - 1, height - 1) };
      return {
        size,
        cells,
        boxes: [{ label: shape.name ?? INLINE_SHAPE, aabb }],
        implicitAxis: plane === "xy" ? "z" : plane === "xz" ? "y" : "x",
        notes: new Map(),
        legend,
        instances: [],
      };
    };

    /** Finds the document of a part such as `fan.inner-loop`, or reports why it cannot be used. */
    const findImported = (
      { from, part }: NonNullable<ReturnType<typeof importedPart>>,
      span: Span,
      wanted?: "shape",
    ) => {
      const fail = (message: string) => {
        reportOnce(`Line ${span.line}: ${message}`, span);
        return undefined;
      };
      const extDoc = opts.resolveSchematic?.(from.path);
      if (!extDoc) return fail(`unknown schematic "${from.path}" (imported as "${from.alias}").`);
      const parts = partsOf(extDoc).filter(({ kind }) => !wanted || kind === wanted);
      if (!parts.some(({ name }) => name === part)) {
        const names = parts.map(({ name }) => `"${name}"`).join(", ");
        const it = names ? `it has ${names}` : `it has no named ${wanted ?? "part"}s`;
        return fail(`"${from.path}" has no ${wanted ?? "part"} "${part}" (${it}).`);
      }
      const partKey = `${from.path}.${part}`;
      if (activeStack.has(partKey)) return fail(`cyclic schematic import "${partKey}".`);
      return { extDoc, path: from.path, stack: new Set([...activeStack, partKey]) };
    };

    const resolveTarget = (
      targetName: string,
      childParamOverrides: Record<string, Value>,
      span: Span,
      instanceId: string,
    ): Volume | null => {
      const given = { target: targetName, params: childParamOverrides, span };
      const unknownParams = (known: string[]) => reportUnknown(given, known);

      if (isOneTooMany(span)) return null;

      // 1. Local named slice
      const localSlice = scope.slices.get(targetName);
      if (localSlice) {
        if (localSlice.node.span.start >= span.start) {
          errors.push({
            message: `Line ${span.line}: slice "${targetName}" is used before it is declared (line ${localSlice.node.span.line}).`,
            span,
          });
          return null;
        }
        return withChildScope(localSlice.home, null, given, () =>
          buildSliceVolume(localSlice.node, instanceId),
        );
      }

      // 1b. Local shape, which has to have blocks to be placed
      const localShape = curDoc.shapes.find((s) => s.name === targetName);
      if (localShape) {
        const problem =
          localShape.span.start >= span.start
            ? `shape "${targetName}" is used before it is declared (line ${localShape.span.line}).`
            : undefined;
        if (problem) {
          reportOnce(`Line ${span.line}: ${problem}`, span);
          return null;
        }
        return buildShapeVolume(localShape, instanceId, rootScope, given, shownParts.has(span));
      }

      // 2. Local subcomponent (with declare-before-use and cycle checks)
      const localSub = subMap.get(targetName);
      if (localSub) {
        if (localSub.span.start >= span.start) {
          errors.push({
            message: `Line ${span.line}: subcomponent "${targetName}" is used before it is declared (line ${localSub.span.line}).`,
            span,
          });
          return null;
        }
        if (activeLocalSubs.has(targetName)) {
          errors.push({
            message: `Line ${span.line}: cyclic subcomponent reference "${targetName}".`,
            span,
          });
          return null;
        }
        activeLocalSubs.add(targetName);
        const vol = withChildScope(rootScope, localSub, given, () =>
          composeContainer(localSub.items, localSub.options, "error", "bounding-box", false),
        );
        activeLocalSubs.delete(targetName);
        return isRoot ? withProvenance(vol, { subcomponentName: localSub.name }) : vol;
      }

      // 3. Part of an imported library schematic (`fan.inner-loop`)
      const imported = importedPart(curDoc, targetName);
      if (imported) {
        const found = findImported(imported, span);
        if (!found) return null;
        const only = { part: imported.part, params: childParamOverrides, span };
        const { extDoc, path, stack } = found;
        return inSchematic(
          path,
          extDoc,
          span,
          () => composeInternal(extDoc, {}, stack, path, false, only).volume,
        );
      }

      // 4. Imported library schematic
      const resolvedPath = importPaths.get(targetName) ?? targetName;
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
          if (!extDoc.build && definedParts(extDoc).length) {
            const { alias } = curDoc.imports.find((i) => i.path === resolvedPath) ?? {};
            const names = partsOf(extDoc)
              .filter(({ outline }) => !outline)
              .map(({ name }) => `"${alias ?? "alias"}.${name}"`);
            const instead = names.length
              ? `Insert one of its parts${alias ? "" : ", after importing it under a name"}: ${names.join(", ")}.`
              : "Its shapes are outlines, for a draw line in a shape.";
            reportOnce(
              `Line ${span.line}: "${resolvedPath}" has no build to place. ${instead}`,
              span,
            );
            return null;
          }
          unknownParams(extDoc.params.map((p) => p.name));
          const nextStack = new Set(activeStack);
          nextStack.add(resolvedPath);
          return inSchematic(
            resolvedPath,
            extDoc,
            span,
            () =>
              composeInternal(extDoc, childParamOverrides, nextStack, resolvedPath, false).volume,
          );
        }
      }

      // 5. Implicit 1x1x1 Minecraft block component (e.g. "smooth_stone", "repeater:e2", "copper_bulb[lit=true]")
      const writtenId = targetName.replace(/^minecraft:/, "").split(/[:[]/)[0];
      const cleanId = BLOCK_ALIASES[writtenId] ?? writtenId;
      if (!targetName.includes("/") && isBlock(cleanId)) {
        unknownParams([]);
        const cell = readBlockName(targetName, span);
        if (!cell) return null;
        const cells = new Map<string, VolumeCell>();
        const usedLegend = new Map<string, string>();
        // Air takes up room, so it can clear blocks with `overlap: replace`, but is not a block.
        if (cell.id !== "air") {
          cells.set(keyOf(0, 0, 0), {
            pos: [0, 0, 0],
            cell,
            primarySlice: true,
            instanceId,
          });
          usedLegend.set(scope.blockToSymbol.get(cell.id) ?? cell.id, cell.id);
        }
        return {
          size: [1, 1, 1],
          cells,
          boxes: [{ label: targetName, aabb: { min: [0, 0, 0], max: [0, 0, 0] } }],
          notes: new Map(),
          legend: usedLegend,
          instances: [],
          isAir: cell.id === "air",
        };
      }

      errors.push({
        message: isReadyMade(targetName)
          ? `Line ${span.line}: "${targetName}" is only an outline. ${useOutline(targetName)}`
          : `Line ${span.line}: ${legendSymbol(targetName) ?? `unknown component, slice, or block "${targetName}" (in ${docKey}).`}`,
        span,
      });
      return null;
    };

    if (only) {
      // Everything in this document is declared before an insert in another one.
      const span = { ...only.span, start: Infinity };
      if (only.toDraw) {
        const drawing = resolveDrawing(only.part, only.params, span);
        return { volume: emptyVolume(), resolvedParams, derived, drawing };
      }
      const volume = resolveTarget(only.part, only.params, span, "") ?? emptyVolume();
      return { volume, resolvedParams, derived };
    }

    /** Places everything that was defined next to each other, with the default values of its params. */
    const showParts = (parts: ReturnType<typeof definedParts>) => {
      const itemAt = (part: (typeof parts)[number], at: Vec): ComposeItemNode => {
        // The place of its name comes after its start, so that it counts as declared before.
        const span = { ...(part.nameSpan ?? part.span) };
        const place: ExprNode = {
          kind: "array",
          elements: at.map((value) => ({ kind: "number", value, span })),
          span,
        };
        const entry = { key: "at", keySpan: span, value: place, span };
        if (!part.name) {
          shownParts.add(part.span);
          const others = (part.options?.entries ?? []).filter(({ key }) => key !== "at");
          return { ...part, options: { entries: [...others, entry], span } } as
            | SliceNode
            | ShapeNode;
        }
        shownParts.add(span);
        const target: ExprNode = { kind: "string", value: part.name, span };
        return { kind: "insert", target, options: { entries: [entry], span }, span };
      };
      const compose = (items: ComposeItemNode[]) =>
        composeContainer(items, undefined, "error", "bounding-box", false);
      // Their sizes are only known once they are made. What is wrong with them is reported the second time.
      const known = [errors.length, warnings.length];
      const sizes = parts.map((part) => compose([itemAt(part, [0, 0, 0])]).size);
      errors.length = known[0]!;
      warnings.length = known[1]!;
      reportedNotes.clear();
      drawings.clear();
      const places = spreadOut(sizes);
      return compose(parts.map((part, i) => itemAt(part, places[i]!)));
    };

    // 4. Entry point: `build:`, or without it all parts together
    let finalVol: Volume;
    if (curDoc.build) {
      finalVol = composeContainer(
        curDoc.build.items,
        curDoc.build.options,
        "error",
        "bounding-box",
        isRoot,
      );
    } else {
      const parts = definedParts(curDoc);
      if (!parts.length)
        errors.push({ message: "There is no build:, so there is nothing to show." });
      finalVol = parts.length ? showParts(parts) : emptyVolume();
    }

    // Preserve declared legend entries in declaration order, then append any implicit/imported entries.
    const fullLegend = new Map<string, string>(rootLegend);
    for (const [sym, bid] of finalVol.legend) {
      if (![...fullLegend.values()].includes(bid)) {
        fullLegend.set(sym, bid);
      }
    }
    finalVol.legend = fullLegend;

    // Mistakes in notes that nothing refers to yet. Names can be those of a part that is not placed.
    if (isRoot)
      for (const number of noteNodes.keys())
        if (!docNotes.has(number)) readNote(number, (e) => !e.message.startsWith("Unknown "));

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
    part: vc.part,
  }));

  // A part that is placed several times shows the badge of a note once, in the last of those, like a repeat does.
  const lastPart = new Map<string, string>();
  const inAnyCopy = (part: string, note: number) => `${note} ${part.replace(/#\d+$/gm, "")}`;
  for (const { cell, primarySlice, part } of placedCells)
    if (primarySlice && part)
      for (const note of cell.notes) lastPart.set(inAnyCopy(part, note), part);
  for (const placed of placedCells) {
    const { cell, part } = placed;
    if (part)
      placed.primarySlice &&= cell.notes.some(
        (note) => lastPart.get(inAnyCopy(part, note)) === part,
      );
  }

  const inFull = (list: Diagnostic[]) => list.map((d) => ({ ...d, message: withLine(d) }));

  return {
    size: rootRes.volume.size,
    origin: rootRes.volume.origin ?? [0, 0, 0],
    cells: placedCells,
    instances: rootRes.volume.instances,
    parts: rootRes.volume.parts ?? [],
    params: rootRes.resolvedParams,
    derived: rootRes.derived,
    legend: rootRes.volume.legend,
    notes: rootRes.volume.notes,
    errors: inFull(errors),
    warnings: inFull(warnings),
  };
}
