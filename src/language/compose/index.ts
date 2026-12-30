import type { Cell, Note } from "../cell";
import {
  definedParts,
  importedPart,
  needsPlane,
  partsOf,
  type BranchNode,
  type ComposeBody,
  type ComposeItemNode,
  type Diagnostic,
  type DocumentNode,
  type ExprNode,
  type InsertNode,
  type ObjectEntryNode,
  type OptionsBagNode,
  type OverlapMode,
  type OverlapPolicy,
  type ParamDeclNode,
  type ShapeNode,
  type ShapeStepNode,
  type SignedAxis,
  type SliceNode,
  type Span,
  type SubcomponentNode,
} from "../ast";
import { EvalError, asBoolean, describeValue, evalExpr, type EvalEnv, type Value } from "../expr";
import { isReadyMade, READY_MADE } from "../outlines";
import { BLOCK_ALIASES } from "../parser";
import { LOOK, unknownKeys } from "../options";
import { evalNoteContents, hasBoat, interpolateToken, parseCellToken } from "./cells";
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
  readLayersReversed,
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
  shiftCells,
  unionAabbs,
  withLocked,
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

/** The label of a shape that is written in place, without a name. */
const INLINE_SHAPE = "shape";

const NO_COPIES: readonly number[] = [];
const ONE_COPY: readonly number[] = [0];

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
  `Give it blocks and a plane: insert "${name}" { plane: xz, block: smooth_stone }.`;

/** What an insert makes a shape of, with its blocks as they are for one copy. */
type Look = OptionsBagNode["entries"];

const show = (value: Value) =>
  typeof value === "object" ? describeValue(value) : JSON.stringify(value);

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
    if (!same) return part;
    const copies = Math.max(part.copies, same.copies);
    return { ...part, copies, children: joinParts(part.children, same.children) };
  });
  return [...joined, ...other.values()];
}

export function composeDocument(doc: DocumentNode, opts: ComposeOptions = {}): ComposedScene {
  const isBlock = opts.isBlock ?? (() => true);
  const isItem = opts.isItem ?? (() => true);
  const { statesOf } = opts;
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
        legend: scope.legend,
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
          const decl =
            spanMap?.get(name) ?? (qualifier ? undefined : scope.legendDeclSpan.get(name));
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

    /** What a name is declared as, which can be one item of a list. Undefined if that went wrong. */
    const readDeclared = (
      { item, span }: Pick<ParamDeclNode, "item" | "span">,
      expr: ExprNode,
    ): Value | undefined => {
      try {
        const value = evalExpr(expr, currentEnv(undefined, span.start));
        if (!item) return value;
        if (Array.isArray(value) && value.length === item.count) return value[item.index];
        const given = Array.isArray(value) ? `a list of ${value.length}` : describeValue(value);
        const names = item.count === 1 ? "one name" : `${item.count} names`;
        throw new EvalError(
          `Line ${span.line}: ${names} in brackets need a list of ${item.count}, not ${given}.`,
          expr.span,
        );
      } catch (e) {
        if (!(e instanceof EvalError)) throw e;
        // All names of a list have the same mistake.
        if (!item?.index) pushEvalError(e, span.start);
        return undefined;
      }
    };

    /** A value within the limits of its param: from min to max, or one of its options. */
    const limitParam = (
      p: { name: string; span: Span },
      value: Value,
      fallback: Value,
      { min, max, options }: { min?: number; max?: number; options?: Value[] },
    ): Value => {
      const warn = (message: string) => {
        if (!warnings.some((w) => w.message === message && w.span?.start === p.span.start)) {
          warnings.push({ message, span: p.span });
        }
      };
      const isOption = (v: Value) => options?.some((o) => JSON.stringify(o) === JSON.stringify(v));
      if (options?.length && !isOption(value)) {
        const instead = isOption(fallback) ? fallback : options[0]!;
        warn(
          `Parameter "${p.name}" cannot be ${show(value)}, only ${options.map(show).join(", ")}. It is now ${show(instead)}.`,
        );
        return instead;
      }
      if (typeof value !== "number") return value;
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
        const defVal = readDeclared(p, p.defaultValue) ?? 0;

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
        value = limitParam(p, value, defVal, { min, max, options });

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
        const val = readDeclared(d, d.expr);
        if (val !== undefined) rootVars[d.name] = derived[d.name] = val;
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
      const contents =
        node.contentsExpr && evalNoteContents(node.contentsExpr, currentEnv(), isItem, problems);
      for (const problem of problems) {
        const key = `${problem.span?.start}:${problem.message}`;
        if (!reportedNotes.has(key) && reports(problem)) errors.push(problem);
        reportedNotes.add(key);
      }
      // What an import says is about using it by itself. What is in its blocks is part of the build.
      const note: Note = { text: isRoot ? node.text : "", ...contents };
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
      const reversed = readLayersReversed(getOpt(slice.options, "stack"), plane, errors);
      const layerAxis = plane === "xy" ? "z" : "x";
      // Copies of a slice go up, whichever layer is on top in it.
      const implicitAxis: SignedAxis =
        plane === "xz" ? "y" : reversed ? `-${layerAxis}` : layerAxis;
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
      const locked = readFlag(slice.options, "locked", env, errors);

      // Layers with a label are parts, and then so are those above the first label.
      const parts: ScenePart[] = [];
      const partOfLayer = slice.layers.map((layer, k) => {
        const own = slice.layerLabels?.findLast(({ from }) => from <= k);
        if (!slice.layerLabels) return undefined;
        const key = own?.text ?? `layer ${k + 1}`;
        const known = parts.find((part) => part.key === key);
        known?.layers?.push(k);
        if (!known) {
          const source = own?.span ?? layer[0]!.span;
          const written = isRoot && { source, defines: slice, layers: [k] };
          parts.push({ key, label: key, copies: 1, children: [], ...written });
        }
        return key;
      });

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
            const cell = parseCellToken(expandedToken, tok.notes, tok.span, errors, {
              legend: sliceLegend,
              isBlock,
              isItem,
              statesOf,
              names: Object.keys(env.vars),
            });
            if (!cell) return;
            if (locked !== undefined) cell.locked = locked;
            cell.notes = cell.notes.filter((noteNum) => {
              const note = usedNotes.get(noteNum) ?? readNote(noteNum);
              if (note) {
                if (!isRoot && !note.inventory && !note.passengers) return false;
                usedNotes.set(noteNum, note);
                if (!note.passengers) return true;
                if (hasBoat(cell)) cell.passengers = note.passengers;
                else {
                  errors.push({
                    message: `Line ${tok.span.line}: note ${noteNum} has passengers, which only a boat can have.`,
                    span: tok.span,
                  });
                }
              } else {
                warnings.push({
                  message: `Line ${tok.span.line}: note ${noteNum} has no entry under notes:.`,
                  span: tok.span,
                });
              }
              return true;
            });
            const sym = scope.blockToSymbol.get(cell.id) ?? cell.id;
            usedLegend.set(sym, cell.id);
            const rawHead = expandedToken.split("+")[0]?.split("[")[0]?.split(":")[0] ?? "";
            // The first layer of an xz slice is on top.
            const depth = (plane === "xz") === reversed ? k : numLayers - 1 - k;
            const pos: Vec =
              plane === "xy"
                ? [c, layerRows - 1 - r, depth]
                : plane === "xz"
                  ? [c, depth, r]
                  : [depth, layerRows - 1 - r, c];
            cells.set(keyOf(pos[0], pos[1], pos[2]), {
              pos,
              cell,
              primarySlice: true,
              instanceId,
              part: partOfLayer[k],
              copies: partOfLayer[k] === undefined ? NO_COPIES : ONE_COPY,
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

      // A note that is in several layers gets its badge in the outermost of those, such as the top.
      const depthAxis = plane === "xy" ? 2 : plane === "xz" ? 1 : 0;
      const outermost = new Map<number, number>();
      for (const { pos, cell } of cells.values())
        for (const note of cell.notes)
          outermost.set(note, Math.max(pos[depthAxis], outermost.get(note) ?? 0));
      for (const placed of cells.values())
        placed.primarySlice = placed.cell.notes.some(
          (note) => outermost.get(note) === placed.pos[depthAxis],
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
        ...(parts.length && { parts }),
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

    /** What is defined in this schematic under a name. */
    const definitionOf = (name: string) =>
      scope.slices.get(name)?.node ??
      curDoc.shapes.find((shape) => shape.name === name) ??
      subMap.get(name);

    /** The path of the schematic that an insert places, or a part of. */
    const libraryPath = (name: string) => {
      const path = importedPart(curDoc, name)?.from.path ?? importPaths.get(name) ?? name;
      return opts.resolveSchematic?.(path) && path;
    };

    /** What an insert places, or undefined if that cannot be read, which it reports. */
    const targetOf = (ins: InsertNode): string | undefined => {
      try {
        const target = evalExpr(ins.target, currentEnv(undefined, ins.span.start));
        if (typeof target === "string" && target) return target;
        errors.push({
          message: `Line ${ins.span.line}: insert target must evaluate to a non-empty string.`,
          span: ins.target.span,
        });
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
      }
      return undefined;
    };

    // Helper to compose a list of ComposeItemNode (used by both `subcomponent` and `build`)
    const composeContainer = (
      { items, branches = [] }: ComposeBody,
      containerOptions: OptionsBagNode | undefined,
      parentPolicy: OverlapPolicy,
      parentMode: OverlapMode,
      trackInstances: boolean,
    ): Volume => {
      const stackExpr = getOpt(containerOptions, "stack");
      const writtenAxis = stackExpr ? (readSignedAxis(stackExpr, errors) ?? undefined) : undefined;
      // What comes first in the text is on top, as with the rows and layers of a slice.
      const stackAxis = writtenAxis === "y" ? "-y" : writtenAxis === "-y" ? "y" : writtenAxis;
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
      const covered = new Map<string, VolumeCell[]>();
      const boxes: Array<{ label: string; aabb: AABB }> = [];
      const mergedNotes = new Map<number, Note>();
      const mergedLegend = new Map<string, string>();
      const instances: PlacedInstance[] = [];
      const parts: ScenePart[] = [];
      const partOf = new Map<ComposeItemNode, ScenePart>();
      const addPart = (
        item: ComposeItemNode,
        name: string,
        copies: number,
        children: ScenePart[] = [],
      ) => {
        const label =
          item.label?.text ?? (item.kind === "insert" ? partLabel(item, name) : item.kind);
        const same = parts.filter((p) => p.label === label).length;
        const key = same ? `${label}#${same + 1}` : label;
        const part: ScenePart = { key, label, copies, children };
        if (isRoot) {
          const defines = item.kind === "insert" ? definitionOf(name) : item;
          const place = item.kind === "insert" ? item.target.span : item.span;
          const named = item.kind === "insert" ? defines?.nameSpan : undefined;
          part.source = item.label?.span ?? named ?? place;
          // Without a `build:`, what is defined is shown without being placed.
          if (!shownParts.has(item.span)) part.item = item;
          part.defines = defines;
          if (!defines) part.from = libraryPath(name);
        }
        parts.push(part);
        partOf.set(item, part);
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

      /** Which branches are taken. A condition is only read if it matters, as with `? :`. */
      const taken = new Map<BranchNode, boolean>();
      for (const branch of branches) {
        const { within, before, condition, kind, headerSpan } = branch;
        // After a mistake in a condition there is no telling what to place.
        const isReached =
          (!within || taken.get(within)) && before.every((one) => taken.get(one) === false);
        if (!isReached) continue;
        if (kind === "else") taken.set(branch, true);
        if (!condition) continue;
        try {
          const env = currentEnv(undefined, headerSpan.start);
          taken.set(branch, asBoolean(evalExpr(condition, env), `"${kind}"`, condition.span));
        } catch (err) {
          if (!(err instanceof EvalError)) throw err;
          pushEvalError(err, headerSpan.start);
        }
      }

      for (const [itemIndex, item] of items.entries()) {
        if (item.when && !taken.get(item.when)) continue;
        const instId = ids[itemIndex];

        const insEnv = currentEnv(undefined, item.span.start);
        const targetName =
          item.kind === "insert" ? targetOf(item) : (item.label?.text ?? item.kind);
        if (!targetName) continue;

        // Resolve optional `params: { ... }` passed to the target. They are read again for each
        // repeated copy, with `repeat-index-x` / `repeat-index-y` / `repeat-index-z` always
        // available (`0` on non-repeating axes) plus `repeat-index` on <= 1 repeat axis.
        const paramsExpr = getOpt(item.options, "params");
        if (paramsExpr && paramsExpr.kind !== "object") {
          errors.push({
            message: 'insert "params" must be an object like params: { delay: 120 }.',
            span: paramsExpr.span,
          });
        }
        const reported = new Set<string>();
        let axes = repeatAxes(item.options, stackAxis);
        const perAxis = axes.length > 1;
        const readEach = (entries: ObjectEntryNode[], copy: number, indices: number[]) => {
          const values: Record<string, Value> = {};
          if (!entries.length) return values;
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
          const copyEnv = currentEnv(extra, item.span.start);
          for (const entry of entries) {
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
                  pushEvalError(e, item.span.start);
                }
              }
            }
          }
          return values;
        };

        const readParams = (copy = 0, indices: number[] = []) =>
          readEach(paramsExpr?.kind === "object" ? paramsExpr.entries : [], copy, indices);
        // The blocks of a shape are read for each copy as well. One that is written here has its own.
        const look = (item.kind === "insert" ? (item.options?.entries ?? []) : []).filter(
          ({ key }) => LOOK.includes(key),
        );
        const isBlockOf = ({ key }: ObjectEntryNode) => key !== "plane" && key !== "diagonals";
        const readLook = (copy = 0, indices: number[] = []): Look => {
          const blocks = readEach(look.filter(isBlockOf), copy, indices);
          return look.flatMap((entry) => {
            if (!isBlockOf(entry)) return entry;
            const block = blocks[entry.key];
            if (typeof block === "string" && block)
              return { ...entry, value: { kind: "string", value: block, span: entry.value.span } };
            const { span } = entry.value;
            // What cannot be read has been reported.
            if (block !== undefined && entry.value.kind !== "object")
              reportOnce(`Line ${span.line}: expected a block, not ${describeValue(block)}.`, span);
            return [];
          });
        };

        const importAlias =
          isRoot && item.kind === "insert"
            ? item.target.kind === "ident" && importPaths.has(item.target.name)
              ? item.target.name
              : (
                  importedPart(curDoc, targetName)?.from ??
                  curDoc.imports.find((u) => u.path === targetName || u.alias === targetName)
                )?.alias
            : undefined;
        const rotateDeg = readRotate(getOpt(item.options, "rotate"), insEnv, errors);
        const flips = readFlips(getOpt(item.options, "flip"), errors);

        /** What is written here instead of inserted. It reads whether it is `locked` by itself. */
        const buildInPlace = (part: SliceNode | ShapeNode) =>
          part.kind === "slice"
            ? buildSliceVolume(part, instId)
            : buildShapeVolume(
                part,
                instId,
                scope,
                { target: targetName, params: {}, span: part.span },
                shownParts.has(part.span),
              );

        // Resolve target volume (1. local slice, 2. local subcomponent, 3. part of an import,
        // 4. library schematic, 5. implicit 1x1x1 block) and apply transforms (rotate then flip), once per set of params.
        const variants = new Map<string, Volume | null>();
        const locked =
          item.kind === "insert" ? readFlag(item.options, "locked", insEnv, errors) : undefined;
        let isAir = false;
        const volumeFor = (params: Record<string, Value>, made: Look): Volume | null => {
          const written = made.map(({ value }) => value.kind === "string" && value.value);
          const key = JSON.stringify([params, written]);
          let volume = variants.get(key);
          if (volume === undefined) {
            const target =
              item.kind === "insert"
                ? resolveTarget(targetName, params, item.span, instId, made)
                : buildInPlace(item);
            isAir = !!target?.isAir;
            const raw = target && locked !== undefined ? withLocked(target, locked) : target;
            volume =
              raw &&
              applyTransforms(
                isRoot && item.kind === "insert"
                  ? withProvenance(raw, { insertSpan: item.span, importAlias })
                  : raw,
                rotateDeg,
                flips,
              );
            variants.set(key, volume);
          }
          return volume;
        };

        const childParamOverrides = readParams();
        const made = readLook();
        if (
          item.kind === "insert" &&
          paramsExpr &&
          !shapeNamed(targetName)?.node &&
          isReadyMade(targetName)
        )
          checkCorner(targetName, paramsExpr);
        const transformed = made.length === look.length && volumeFor(childParamOverrides, made);
        if (!transformed) continue;

        // Expand repeats
        const itemPolicy = readOverlapPolicy(
          getOpt(item.options, "overlap"),
          defaultPolicy,
          errors,
        );
        const itemMode = readOverlapMode(getOpt(item.options, "overlap-mode"), defaultMode, errors);

        let repeatPolicy = itemPolicy;
        let repeatMode = itemMode;
        const repOverlapExpr = getOpt(item.options, "repeat-overlap");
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
        axes = repeatAxes(item.options, implicitAxis);
        const dims = parseRepeatDims(item.options, implicitAxis, transformed.size, insEnv, errors);
        const repeatOffsets = expandRepeatOffsets(
          dims,
          transformed.size,
          insEnv,
          item.span,
          errors,
        );
        if (repeatOffsets.length === 0) continue;
        const estimatedTotal = cells.size + transformed.cells.size * repeatOffsets.length;
        if (estimatedTotal > MAX_BLOCKS) {
          errors.push({
            message: `Line ${item.span.line}: "${targetName}" would bring this to ${estimatedTotal} blocks, over the limit of ${MAX_BLOCKS}.`,
            span: item.span,
          });
          continue;
        }

        // Assemble repeated copies into a local repeat volume first (checking `repeat-overlap`).
        const repCells = new Map<string, VolumeCell>();
        const repCovered = new Map<string, VolumeCell[]>();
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
          !getOpt(item.options, "params") &&
          !look.length
            ? new Map(repeatOffsets.map((offset, idx) => [keyOf(...offset), idx]))
            : undefined;
        for (let idx = 0; idx < repeatOffsets.length; idx++) {
          const off = repeatOffsets[idx]!;
          if (lastAt && lastAt.get(keyOf(...off)) !== idx) continue;
          const indices = dimensionIndices(
            idx,
            dims.map((d) => d.count),
          );
          const copy: Volume =
            (idx && volumeFor(readParams(idx, indices), readLook(idx, indices))) || transformed;
          if (cells.size + repCells.size + copy.cells.size > MAX_BLOCKS) {
            errors.push({
              message: `Line ${item.span.line}: "${targetName}" exceeds the limit of ${MAX_BLOCKS} blocks.`,
              span: item.span,
            });
            exceededLimit = true;
            break;
          }
          for (const [sym, bid] of copy.legend) repLegend.set(sym, bid);
          if (copy !== transformed) repParts = joinParts(repParts, copy.parts);
          const remap = allocateNotes(copy.notes, repNotes);
          mergeVolumeInto(
            repCells,
            repCovered,
            repBoxes,
            copy,
            off,
            targetName,
            repeatPolicy,
            repeatMode,
            true,
            undefined,
            remap,
            item.span,
            errors,
            undefined,
            idx,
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
        const atExpr = getOpt(item.options, "at");
        const offsetExpr = getOpt(item.options, "offset");

        // In spatial placement (`at:` or default), copy 0 stays anchored at `at:` so negative steps
        // (e.g. `repeat: { -z: 5 }` or diagonal `[1, 0, -1]`) expand directly from `at:`.
        // In a `stack:` container without `at:`, normalize the repeat group's min corner so it stacks flush.
        const normalizeRepeat = !atExpr && !!stackAxis;
        const shift: Vec = normalizeRepeat
          ? [-repBounds.min[0], -repBounds.min[1], -repBounds.min[2]]
          : [0, 0, 0];
        const repVolume = { cells: repCells, covered: repCovered };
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
          ...(normalizeRepeat ? shiftCells(repVolume, shift) : repVolume),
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
          covered,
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
          item.span,
          errors,
          addPart(item, targetName, repeatOffsets.length, repParts),
        );

        if (trackInstances) {
          instances.push({
            id: instId,
            target: item.kind === "insert" ? targetName : `(inline ${item.kind})`,
            label: item.label?.text,
            astNode: item,
            bounds: unionAabbs(placedAabbs),
            copyCount: repeatOffsets.length,
            resolvedParams: childParamOverrides,
            children: assembledVol.instances,
          });
        }
      }

      // What places nothing here can still be opened and changed.
      if (isRoot) {
        for (const item of items) {
          if (partOf.has(item)) continue;
          const target = item.kind === "insert" ? item.target : undefined;
          const written = curDoc.source.slice(item.span.start, item.span.end).split(/\s+/)[1];
          const name =
            target?.kind === "string"
              ? target.value
              : target?.kind === "ident"
                ? target.name
                : (written ?? item.kind);
          addPart(item, name, 0);
        }
        const inOrder = items.map((item) => partOf.get(item)!);
        parts.splice(0, parts.length, ...inOrder);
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
              label: item.label?.text,
              astNode: item,
              bounds: { min: [0, 0, 0], max: [0, 0, 0] },
              copyCount: 0,
              resolvedParams: {},
              children: [],
            },
        );
        instances.splice(0, instances.length, ...all);
      }

      // A single slice or shape without a name says nothing about the part that it is all of, if it is there once, as
      // it is written. What is inserted can be called "slice" too, but that is a name.
      const [sole, ...others] = parts;
      const soleItem = [...partOf.keys()][0];
      if (
        sole &&
        !others.length &&
        soleItem.kind !== "insert" &&
        !soleItem.label &&
        !soleItem.when &&
        !["repeat", "rotate", "flip"].some((key) => getOpt(soleItem.options, key)) &&
        (sole.children.length || !trackInstances)
      ) {
        parts.splice(0, 1, ...sole.children);
        // Its key is all of the path, or is followed by a separator.
        for (const vc of new Set([...cells.values(), ...[...covered.values()].flat()])) {
          vc.part = vc.part?.slice(sole.key.length + 1) || undefined;
          vc.copies = vc.copies?.slice(1);
        }
      }

      // Normalize container bounds to [0, 0, 0]
      if (boxes.length === 0) {
        return {
          size: [1, 1, 1],
          cells,
          covered,
          boxes,
          implicitAxis: writtenAxis,
          notes: mergedNotes,
          legend: mergedLegend,
          instances,
          parts,
        };
      }
      const totalBounds = unionAabbs(boxes.map((b) => b.aabb));
      const shift: Vec = [-totalBounds.min[0], -totalBounds.min[1], -totalBounds.min[2]];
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
        ...shiftCells({ cells, covered }, shift),
        boxes: normBoxes,
        implicitAxis: writtenAxis,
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
              const defVal = readDeclared(p, p.defaultValue) ?? 0;
              const value = Object.hasOwn(given.params, p.name) ? given.params[p.name] : defVal;
              const limit = (key: "min" | "max" | "options"): Value | undefined => {
                const expr = getOpt(p.options, key);
                if (!expr) return undefined;
                try {
                  return evalExpr(expr, currentEnv(undefined, p.span.start));
                } catch (e) {
                  if (e instanceof EvalError) pushEvalError(e, p.span.start);
                  return undefined;
                }
              };
              const [min, max, options] = [limit("min"), limit("max"), limit("options")];
              const val = limitParam(p, value, defVal, {
                min: typeof min === "number" ? min : undefined,
                max: typeof max === "number" ? max : undefined,
                options: Array.isArray(options) ? options : undefined,
              });
              innerVars[p.name] = val;
              childVars[p.name] = val;
            } else if (decl.kind === "derived") {
              const d = decl.node;
              const val = readDeclared(d, d.expr);
              if (val !== undefined) innerVars[d.name] = childVars[d.name] = val;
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
        const report = (message: string) => reportOnce(message, span);
        const { width, height = width, ...others } = params;
        const isOld = width !== undefined || height !== undefined;
        const size = width === height ? width : [width ?? 9, height];
        if (isOld)
          report(
            `Line ${span.line}: "${name}" has one size instead of a width and a height, such as size: ${JSON.stringify(size).replace(",", ", ")}.`,
          );
        reportUnknown({ target: name, params: others, span }, READY_MADE[name]!.params);
        return readyMadeDrawing(name, isOld ? { size, ...others } : others, span, report);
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

    const checkCorner = (name: string, params: ExprNode) => {
      const problem =
        params.kind === "object" && isReadyMade(name) && cornerProblem(name, params.entries);
      if (problem) reportOnce(`Line ${params.span.line}: ${problem}`, params.span);
    };

    /** Draws a shape with the params that it was given. */
    const drawShape = (shape: ShapeNode, home: ScopeState, given: Given): OwnDrawing | null => {
      activeShapes.add(shape);
      // This stands before the names of the shape itself.
      const locked = withChildScope(home, null, { ...given, params: {} }, () =>
        readFlag(shape.options, "locked", currentEnv(undefined, shape.span.start), errors),
      );
      const drawing = withChildScope(home, shape, given, () => {
        const envAt = (step: ShapeStepNode, copy: number) =>
          currentEnv({ "repeat-index": copy }, step.span.start);
        const reported = new Set<string>();
        /** All copies of a line have the same mistakes. */
        const reportEach = (e: EvalError, step: ShapeStepNode) => {
          const key = `${e.span.start}:${e.message}`;
          if (!reported.has(key)) pushEvalError(e, step.span.start);
          reported.add(key);
        };
        const drawn = drawSteps(shape.steps, {
          envAt,
          drawingOf: (step, name, copy) => {
            const params: Record<string, Value> = {};
            const node = getOpt(step.options, "params");
            if (node && node.kind !== "object")
              reportOnce(
                `Line ${node.span.line}: "params" must be an object like params: { size: 9 }.`,
                node.span,
              );
            else {
              if (node && !curDoc.shapes.some((s) => s.name === name)) checkCorner(name, node);
              for (const { key, value } of node?.entries ?? []) {
                try {
                  params[key] = evalExpr(value, envAt(step, copy));
                } catch (e) {
                  if (!(e instanceof EvalError)) throw e;
                  reportEach(e, step);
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
            else reportEach(e, step);
          },
        });
        return drawn && { ...drawn, locked };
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
      return parseCellToken(written, [], span, errors, {
        legend: new Map(),
        isBlock,
        isItem,
        statesOf,
        allowDirectBlockId: true,
      });
    };

    /** What is wrong if this names a symbol of the legend, which would be lost in a text. */
    const legendSymbol = (written: string) => {
      const name = written.replace(/^minecraft:/, "").split(/[:[+]/)[0]!;
      const id = scope.legend.get(name);
      return id && !isBlock(BLOCK_ALIASES[name] ?? name)
        ? `"${name}" is a symbol of the legend, which is written without quotes.`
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
      if (!drawing.hasBlocks && !asSample) {
        const it = shape.name ? `shape "${shape.name}"` : "this shape";
        const instead = shape.name
          ? useOutline(shape.name)
          : 'Give it blocks: draw "circle" { block: smooth_stone }.';
        reportOnce(`Line ${given.span.line}: ${it} is only an outline. ${instead}`, given.span);
        return null;
      }
      const plane = getOpt(shape.options, "plane");
      if (drawing.hasBlocks && !plane) reportOnce(needsPlane(shape), shape.nameSpan ?? shape.span);
      return flatVolume(drawing, plane, instanceId, given.span, shape);
    };

    /** The shape that an insert names, if it does. The ready-made ones have no node. */
    const shapeNamed = (name: string): { node?: ShapeNode } | undefined => {
      const isIn = ({ shapes }: DocumentNode, part: string) => {
        const node = shapes.find((shape) => shape.name === part);
        return node && { node };
      };
      if (scope.slices.has(name)) return undefined;
      const own = isIn(curDoc, name);
      if (own || subMap.has(name)) return own;
      const imported = importedPart(curDoc, name);
      const extDoc = imported && opts.resolveSchematic?.(imported.from.path);
      if (extDoc) return isIn(extDoc, imported.part);
      return isReadyMade(name) && !importPaths.has(name) ? {} : undefined;
    };

    /** Builds a Volume from a shape that an insert gives its blocks, or its plane. */
    const buildDrawnVolume = (
      { node }: { node?: ShapeNode },
      { target, params, span }: Given,
      look: Look,
      instanceId: string,
    ): Volume | null => {
      let locked: boolean | undefined;
      const step: ShapeStepNode = {
        kind: "draw",
        target: { kind: "string", value: target, span },
        options: { entries: look.filter(({ key }) => key !== "plane"), span },
        span,
      };
      const drawing = drawSteps([step], {
        envAt: () => currentEnv(undefined, span.start),
        drawingOf: () => {
          const drawn = resolveDrawing(target, params, span);
          locked = drawn?.locked;
          return drawn;
        },
        cellOf: (written, at) => readBlockName(written, at.span),
        report: (message, at) => reportOnce(message, at.span),
        reportEval: (e) => pushEvalError(e, span.start),
      });
      if (!drawing) return null;
      if (!drawing.hasBlocks) {
        reportOnce(
          `Line ${span.line}: "${target}" is only an outline. ${useOutline(target)}`,
          span,
        );
        return null;
      }
      const plane =
        look.find(({ key }) => key === "plane")?.value ?? getOpt(node?.options, "plane");
      if (!plane)
        reportOnce(
          `Line ${span.line}: a shape needs a plane, such as insert "${target}" { plane: xz } to lie flat (or xy or zy to stand up).`,
          span,
        );
      return flatVolume({ ...drawing, locked }, plane, instanceId, span);
    };

    /** Lays a drawing on its plane. `shape` is where it is written, if it has a place of its own. */
    const flatVolume = (
      { hasBlocks, locked, outline, blocks: drawn }: OwnDrawing,
      planeNode: ExprNode | undefined,
      instanceId: string,
      span: Span,
      shape?: ShapeNode,
    ): Volume | null => {
      const { width, height, cells: covered } = outline;
      const plane = readPlane(planeNode, errors);
      const blocks = drawn.filter(({ cell }) => cell.id !== "air");
      const place = (x: number, y: number): Vec =>
        plane === "xy" ? [x, y, 0] : plane === "xz" ? [x, 0, y] : [0, y, x];
      const count = hasBlocks ? blocks.length : covered.reduce((sum, is) => sum + is, 0);
      if (count > MAX_BLOCKS) {
        reportOnce(
          `Line ${span.line}: this shape has ${count} blocks, over the limit of ${MAX_BLOCKS}.`,
          span,
        );
        return null;
      }

      const cells = new Map<string, VolumeCell>();
      const legend = new Map<string, string>();
      const put = (x: number, y: number, cell: Cell, cellSpan: Span) => {
        const pos = place(x, y);
        cells.set(keyOf(...pos), {
          pos,
          cell: locked === undefined ? cell : { ...cell, locked },
          primarySlice: true,
          instanceId,
          provenance:
            isRoot && shape
              ? { cellSpan, sliceSpan: shape.span, sliceName: shape.name }
              : undefined,
        });
      };
      if (!hasBlocks) {
        covered.forEach((is, i) => {
          if (is)
            put(i % width, Math.floor(i / width), SAMPLE, shape?.nameSpan ?? shape?.span ?? span);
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
        boxes: [{ label: shape?.name ?? INLINE_SHAPE, aabb }],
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
      look: Look = [],
    ): Volume | null => {
      const given = { target: targetName, params: childParamOverrides, span };
      const unknownParams = (known: string[]) => reportUnknown(given, known);

      if (isOneTooMany(span)) return null;

      const drawn = shapeNamed(targetName);
      if (drawn && (look.length || !drawn.node)) {
        return buildDrawnVolume(drawn, given, look, instanceId);
      }
      if (look.length) {
        const [{ key, keySpan }] = look as [ObjectEntryNode];
        reportOnce(
          `Line ${keySpan.line}: "${key}" is for a shape, which "${targetName}" is not.`,
          keySpan,
        );
        return null;
      }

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
          composeContainer(localSub, localSub.options, "error", "bounding-box", false),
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
      const writtenId = targetName.replace(/^minecraft:/, "").split(/[:[+]/)[0];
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
        message: `Line ${span.line}: ${legendSymbol(targetName) ?? `unknown component, slice, or block "${targetName}" (in ${docKey}).`}`,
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
        composeContainer({ items }, undefined, "error", "bounding-box", false);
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
        curDoc.build,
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

  const placedCells: PlacedCell[] = [...rootRes.volume.cells.values()].map((vc) => ({ ...vc }));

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

  // The blocks of a note from another schematic can all have been replaced by something else.
  const ownNotes = new Set(doc.notes.map(({ number }) => number));
  const placedNotes = new Set(placedCells.flatMap(({ cell }) => cell.notes));
  const notes = new Map(
    [...rootRes.volume.notes].filter(([n]) => ownNotes.has(n) || placedNotes.has(n)),
  );

  const inFull = (list: Diagnostic[]) => list.map((d) => ({ ...d, message: withLine(d) }));

  return {
    size: rootRes.volume.size,
    origin: rootRes.volume.origin ?? [0, 0, 0],
    cells: placedCells,
    covered: rootRes.volume.covered ?? new Map(),
    instances: rootRes.volume.instances,
    parts: rootRes.volume.parts ?? [],
    params: rootRes.resolvedParams,
    derived: rootRes.derived,
    legend: rootRes.volume.legend,
    notes,
    errors: inFull(errors),
    warnings: inFull(warnings),
  };
}
