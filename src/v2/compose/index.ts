import type { Note } from "../../parser";
import {
  importedPart,
  partsOf,
  type ComposeItemNode,
  type Diagnostic,
  type DocumentNode,
  type InsertNode,
  type OptionsBagNode,
  type OverlapMode,
  type OverlapPolicy,
  type SignedAxis,
  type SliceNode,
  type Span,
  type SubcomponentNode,
} from "../ast";
import { EvalError, describeValue, evalExpr, type EvalEnv, type Value } from "../expr";
import { BLOCK_ALIASES } from "../parser";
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

/** The label of a slice that is written in place, without a name. */
const INLINE_SLICE = "slice";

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
  const errors: Diagnostic[] = [...doc.errors];
  const warnings: Diagnostic[] = [...doc.warnings];
  let instanceCounter = 0;
  let insertCount = 0;

  const composeInternal = (
    curDoc: DocumentNode,
    paramOverrides: Record<string, Value>,
    activeStack: Set<string>,
    docKey: string,
    isRoot: boolean,
    /** Composes only this subcomponent or named slice, placed by the insert at `span`. */
    only?: { part: string; params: Record<string, Value>; span: Span },
  ): {
    volume: Volume;
    resolvedParams: ResolvedParam[];
    derived: Record<string, Value>;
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

    // 2. Evaluate notes for this document (notes live at the bottom like footnotes).
    const docNotes = new Map<number, Note>();
    for (const n of curDoc.notes) {
      const inventory = n.inventoryExpr
        ? evalInventoryObject(n.inventoryExpr, currentEnv(undefined, n.span.start), isItem, errors)
        : undefined;
      docNotes.set(n.number, { text: n.text, inventory });
    }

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
              false,
            );
            if (!cell) return;
            if (interactive !== undefined) cell.interactive = interactive;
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
        // A single slice without a name says nothing about the part that it is all of.
        const all = children.length === 1 && children[0]!.label === INLINE_SLICE;
        parts.push({ key, label, copies, children: all ? [] : children });
        return key;
      };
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
            "slice",
            itemPolicy,
            itemMode,
            true,
            trackInstances ? instId : undefined,
            remap,
            item.span,
            errors,
            addPart(INLINE_SLICE),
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
          if (e instanceof EvalError) pushEvalError(e, ins.span.start);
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
        const volumeFor = (params: Record<string, Value>): Volume | null => {
          const key = JSON.stringify(params);
          let volume = variants.get(key);
          if (volume === undefined) {
            const target = resolveTarget(targetName, params, ins.span, instId);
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
        const identityNotes = new Map<number, number>();

        const repNotes = new Map(transformed.notes);
        const repLegend = new Map(transformed.legend);
        let repParts = transformed.parts;
        let exceededLimit = false;
        for (let idx = 0; idx < repeatOffsets.length; idx++) {
          const off = repeatOffsets[idx]!;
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
          for (const [n, note] of copy.notes) repNotes.set(n, note);
          for (const [sym, bid] of copy.legend) repLegend.set(sym, bid);
          for (const n of copy.notes.keys()) identityNotes.set(n, n);
          if (copy !== transformed) repParts = joinParts(repParts, copy.parts);
          mergeVolumeInto(
            repCells,
            repBoxes,
            copy,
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
        }
        if (exceededLimit) continue;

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
          itemMode,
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

    const resolveTarget = (
      targetName: string,
      childParamOverrides: Record<string, Value>,
      span: Span,
      instanceId: string,
    ): Volume | null => {
      const unknownParams = (known: (name: string) => boolean) => {
        for (const name of Object.keys(childParamOverrides)) {
          if (known(name)) continue;
          const message = `Line ${span.line}: "${targetName}" has no parameter "${name}".`;
          if (!errors.some((e) => e.message === message)) errors.push({ message, span });
        }
      };

      // Scoping is lexical: a child sees the scope it was written in, not its caller's.
      const withChildScope = <T>(
        home: ScopeState,
        sub: SubcomponentNode | null,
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
            unknownParams((name) => declaredParams.has(name));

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
                const given = Object.hasOwn(childParamOverrides, p.name)
                  ? childParamOverrides[p.name]
                  : defVal;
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
                const val = clampParam(p, given, limit("min"), limit("max"));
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
            unknownParams((name) => Object.hasOwn(home.vars, name));
            for (const [k, v] of Object.entries(childParamOverrides)) {
              innerVars[k] = v;
              childVars[k] = v;
            }
          }

          return compose();
        } finally {
          scope = callerScope;
        }
      };

      if (++insertCount > MAX_INSERTS) {
        if (insertCount === MAX_INSERTS + 1)
          errors.push({ message: `There are more than ${MAX_INSERTS} inserts in all.`, span });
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
        return withChildScope(localSlice.home, null, () =>
          buildSliceVolume(localSlice.node, instanceId),
        );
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
        const vol = withChildScope(rootScope, localSub, () =>
          composeContainer(localSub.items, localSub.options, "error", "bounding-box", false),
        );
        activeLocalSubs.delete(targetName);
        return isRoot ? withProvenance(vol, { subcomponentName: localSub.name }) : vol;
      }

      // 3. Part of an imported library schematic (`fan.inner-loop`)
      const imported = importedPart(curDoc, targetName);
      if (imported) {
        const { from, part } = imported;
        const extDoc = opts.resolveSchematic?.(from.path);
        const parts = extDoc ? partsOf(extDoc).map((p) => `"${p.name}"`) : [];
        if (!extDoc || !parts.includes(`"${part}"`)) {
          errors.push({
            message: !extDoc
              ? `Line ${span.line}: unknown schematic "${from.path}" (imported as "${from.alias}").`
              : `Line ${span.line}: "${from.path}" has no part "${part}" (${parts.length ? `it has ${parts.join(", ")}` : "it has no named parts"}).`,
            span,
          });
          return null;
        }
        const partKey = `${from.path}.${part}`;
        if (activeStack.has(partKey)) {
          errors.push({
            message: `Line ${span.line}: cyclic schematic import "${partKey}".`,
            span,
          });
          return null;
        }
        return composeInternal(extDoc, {}, new Set([...activeStack, partKey]), from.path, false, {
          part,
          params: childParamOverrides,
          span,
        }).volume;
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
          unknownParams((name) => extDoc.params.some((p) => p.name === name));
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

      // 5. Implicit 1x1x1 Minecraft block component (e.g. "smooth_stone", "repeater:e2", "copper_bulb[lit=true]")
      const writtenId = targetName.replace(/^minecraft:/, "").split(/[:[]/)[0];
      const cleanId = BLOCK_ALIASES[writtenId] ?? writtenId;
      if (!targetName.includes("/") && isBlock(cleanId)) {
        unknownParams(() => false);
        const cell = parseCellToken(
          targetName,
          [],
          scope.legend,
          isBlock,
          isItem,
          span,
          errors,
          true,
        );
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
        };
      }

      errors.push({
        message: `Line ${span.line}: unknown component, slice, or block "${targetName}" (in ${docKey}).`,
        span,
      });
      return null;
    };

    if (only) {
      // Everything in this document is declared before an insert in another one.
      const span = { ...only.span, start: Infinity };
      const volume = resolveTarget(only.part, only.params, span, "") ?? {
        size: [1, 1, 1],
        cells: new Map(),
        boxes: [],
        notes: new Map(),
        legend: new Map(),
        instances: [],
      };
      return { volume, resolvedParams, derived };
    }

    // 4. Entry point: `build:` block, OR implicit single top-level `slice:`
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
    const fullLegend = new Map<string, string>(rootLegend);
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
    part: vc.part,
  }));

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
    errors,
    warnings,
  };
}
