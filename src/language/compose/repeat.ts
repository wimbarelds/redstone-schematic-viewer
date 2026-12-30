import type {
  Diagnostic,
  ExprNode,
  OptionsBagNode,
  OverlapMode,
  OverlapPolicy,
  SignedAxis,
  Span,
} from "../ast";
import type { Cell } from "../cell";
import { EvalError, describeValue, evalExpr, type EvalEnv, type Value } from "../expr";
import { unknownKeys } from "../options";
import { getOpt, readSignedAxis, readVec3 } from "./options";
import {
  MAX_REPEAT_COPIES,
  PART_SEPARATOR,
  aabbIntersects,
  keyOf,
  pointInAabb,
  shiftAabb,
  unionAabbs,
  type AABB,
  type Vec,
  type Volume,
  type VolumeCell,
} from "./types";

// ---------------------------------------------------------------------------
// Volume merging with overlap & overlap-mode rules
// ---------------------------------------------------------------------------

/** What a list of boxes takes up together. Boxes are only ever added to it, and one by one for each copy. */
const knownBounds = new WeakMap<object, { aabb: AABB; count: number }>();

function boundsOf(boxes: Array<{ aabb: AABB }>): AABB {
  const known = knownBounds.get(boxes);
  const added = boxes.slice(known?.count ?? 0).map((b) => b.aabb);
  const aabb = unionAabbs(known ? [known.aabb, ...added] : added);
  knownBounds.set(boxes, { aabb, count: boxes.length });
  return aabb;
}

const AIR: Cell = { id: "air", dir: "", setting: "", notes: [], token: "air" };

/** Are they of the same part, and of the same copy of it? */
const isSamePart = (a: VolumeCell, b: VolumeCell) =>
  a.part === b.part &&
  (a.copies === b.copies ||
    (a.copies?.length === b.copies?.length && !!a.copies?.every((n, i) => n === b.copies![i])));

/** Of each part, only the last block in a place can come into view: it hides the ones below along with itself. */
function cover(covered: Map<string, VolumeCell[]>, key: string, ...added: VolumeCell[]) {
  let list = covered.get(key) ?? [];
  for (const vc of added) list = [...list.filter((other) => !isSamePart(other, vc)), vc];
  covered.set(key, list);
}

/** Takes the blocks out of a box, by looking at either its places or all blocks, whichever are fewer. */
function carve(cells: Map<string, VolumeCell>, box: AABB, onTaken: (vc: VolumeCell) => void) {
  const { min, max } = box;
  const places = (max[0] - min[0] + 1) * (max[1] - min[1] + 1) * (max[2] - min[2] + 1);
  if (places > cells.size) {
    for (const [key, vc] of cells)
      if (pointInAabb(vc.pos, box)) {
        cells.delete(key);
        onTaken(vc);
      }
    return;
  }
  for (let x = min[0]; x <= max[0]; x++)
    for (let y = min[1]; y <= max[1]; y++)
      for (let z = min[2]; z <= max[2]; z++) {
        const key = keyOf(x, y, z);
        const vc = cells.get(key);
        if (!vc) continue;
        cells.delete(key);
        onTaken(vc);
      }
}

export function mergeVolumeInto(
  targetCells: Map<string, VolumeCell>,
  targetCovered: Map<string, VolumeCell[]>,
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
  part?: string,
  /** Which copy of the part it is, while its copies are put together. */
  copy?: number,
): AABB[] {
  const shiftedBoxes = incoming.boxes.map((b) => ({
    label,
    aabb: shiftAabb(b.aabb, offset),
  }));
  const incomingAabbs = shiftedBoxes.map((b) => b.aabb);

  const known = new Map<string, readonly number[]>();
  /** Most blocks share the list of their copies. */
  const ofCopy = (within: readonly number[] = []) => {
    if (copy === undefined) return within;
    const key = within.join();
    const all = known.get(key) ?? [copy, ...within];
    known.set(key, all);
    return all;
  };

  const touching =
    targetBoxes.length > 0 &&
    incomingAabbs.length > 0 &&
    aabbIntersects(boundsOf(targetBoxes), unionAabbs(incomingAabbs));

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
      for (const box of incomingAabbs)
        carve(targetCells, box, (taken) => {
          const emptied = { ...taken, cell: AIR, provenance: undefined, part, copies: ofCopy() };
          cover(targetCovered, keyOf(...taken.pos), taken, emptied);
        });
    }
  }

  const inTarget = (vc: VolumeCell): VolumeCell => {
    const notes = vc.cell.notes.map((n) => noteRemap.get(n) ?? n);
    return {
      pos: [vc.pos[0] + offset[0], vc.pos[1] + offset[1], vc.pos[2] + offset[2]],
      cell: notes.every((n, i) => n === vc.cell.notes[i]) ? vc.cell : { ...vc.cell, notes },
      primarySlice: vc.primarySlice && isPrimaryCopy,
      instanceId: instanceId ?? vc.instanceId,
      provenance: vc.provenance,
      part: part && vc.part ? part + PART_SEPARATOR + vc.part : (part ?? vc.part),
      copies: ofCopy(vc.copies),
    };
  };

  /** What came first stays on top. */
  const keepBelow = (key: string, vc: VolumeCell) => {
    const below = inTarget(vc);
    const list = targetCovered.get(key) ?? [];
    if (!list.some((other) => isSamePart(other, below))) targetCovered.set(key, [below, ...list]);
  };

  // Write cells
  for (const vc of incoming.cells.values()) {
    const pos: Vec = [vc.pos[0] + offset[0], vc.pos[1] + offset[1], vc.pos[2] + offset[2]];
    const k = keyOf(pos[0], pos[1], pos[2]);
    const existing = targetCells.get(k);

    if (mode === "bounding-box" && policy === "keep" && touching) {
      if (targetBoxes.some((b) => pointInAabb(pos, b.aabb))) {
        keepBelow(k, vc);
        continue;
      }
    } else if (mode === "non-air") {
      if (existing) {
        if (policy === "error") {
          errors.push({
            message: `Line ${span.line}: "${label}" overlaps an existing block at [${pos[0]}, ${pos[1]}, ${pos[2]}].`,
            span,
          });
          return incomingAabbs;
        }
        if (policy === "keep") {
          keepBelow(k, vc);
          continue;
        }
      }
    }

    const placed = inTarget(vc);
    if (existing && !isSamePart(existing, placed)) cover(targetCovered, k, existing);
    targetCells.set(k, placed);
  }
  for (const list of incoming.covered?.values() ?? []) {
    const added = list.map(inTarget);
    cover(targetCovered, keyOf(...added[0]!.pos), ...added);
  }

  for (const box of shiftedBoxes) targetBoxes.push(box);
  return incomingAabbs;
}

// ---------------------------------------------------------------------------
// Repeat expansion (scalar, axis map, vector list)
// ---------------------------------------------------------------------------

export interface RepeatDimSpec {
  count: number;
  /** Computes displacement for copy index `k` (0..count-1), returning cumulative offset for that dim. */
  offsetsFor(size: Vec, env: EvalEnv, errors: Diagnostic[]): Vec[];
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

export function parseRepeatDims(
  bag: OptionsBagNode | undefined,
  implicitAxis: SignedAxis | undefined,
  size: Vec,
  baseEnv: EvalEnv,
  errors: Diagnostic[],
): RepeatDimSpec[] {
  const repeatExpr = getOpt(bag, "repeat");
  if (!repeatExpr) return [];

  const withExtra = (env: EvalEnv, extra: Record<string, Value>): EvalEnv => ({
    ...env,
    vars: { ...env.vars, ...extra },
    innerVars: { ...(env.innerVars ?? env.vars), ...extra },
  });

  const sizeEnv = withExtra(baseEnv, {
    "size-x": size[0],
    "size-y": size[1],
    "size-z": size[2],
  });

  const stepBagExpr = getOpt(bag, "repeat-step");
  const gapBagExpr = getOpt(bag, "repeat-gap");

  const readCount = (expr: ExprNode): number => {
    try {
      const v = evalExpr(expr, sizeEnv);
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
      offsetsFor(_sz, env, errs) {
        const res: Vec[] = [];
        let acc: Vec = [0, 0, 0];
        for (let k = 0; k < count; k++) {
          if (k === 0) {
            res.push([0, 0, 0]);
            continue;
          }
          const iterEnv = withExtra(env, {
            "size-x": size[0],
            "size-y": size[1],
            "size-z": size[2],
            "repeat-index": k,
          });
          let delta: Vec = [unit[0] * dimSize, unit[1] * dimSize, unit[2] * dimSize];
          if (stepExpr) {
            try {
              const sv = evalExpr(stepExpr, iterEnv);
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
              const gv = evalExpr(gapExpr, iterEnv);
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
      const known = ["count", "axis", "gap", "step", "offset"];
      errors.push(...unknownKeys("an entry of repeat", el.entries, known));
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
          offsetsFor(_sz, env, errs) {
            const out: Vec[] = [];
            for (let k = 0; k < count; k++) {
              const iterEnv = withExtra(env, {
                "size-x": size[0],
                "size-y": size[1],
                "size-z": size[2],
                "repeat-index": k,
              });
              const v = readVec3(offsetExpr, iterEnv, "repeat offset", errs);
              out.push(v ?? [0, 0, 0]);
            }
            return out;
          },
        });
      } else if (stepExpr) {
        dims.push({
          count,
          offsetsFor(_sz, env, errs) {
            const out: Vec[] = [];
            let acc: Vec = [0, 0, 0];
            for (let k = 0; k < count; k++) {
              if (k === 0) {
                out.push([0, 0, 0]);
                continue;
              }
              const iterEnv = withExtra(env, {
                "size-x": size[0],
                "size-y": size[1],
                "size-z": size[2],
                "repeat-index": k,
              });
              const v = readVec3(stepExpr, iterEnv, "repeat step", errs);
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
    const axisIn = (key: string) => key.toLowerCase().replace(/^[+-]/, "");
    const axes = repeatExpr.entries.map(({ key }) => axisIn(key));
    for (const { key, keySpan } of [...stepMap, ...gapMap])
      if (!axes.includes(axisIn(key)))
        errors.push({
          message: `Line ${keySpan.line}: there is no "${key}" in repeat (it has ${axes.join(", ")}).`,
          span: keySpan,
        });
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

/**
 * The axis of each `repeat:` dimension, as written, for `repeat-index-x` and friends. A dimension
 * that moves diagonally, or by a formula, belongs to no single axis.
 */
export function repeatAxes(
  bag: OptionsBagNode | undefined,
  implicitAxis: SignedAxis | undefined,
): Array<"x" | "y" | "z" | null> {
  const expr = getOpt(bag, "repeat");
  const axisOf = (name: string) => name.toLowerCase().replace(/^[+-]/, "") as "x" | "y" | "z";
  if (expr?.kind === "object") {
    return expr.entries.filter((e) => /^[+-]?[xyz]$/i.test(e.key)).map((e) => axisOf(e.key));
  }
  if (expr?.kind !== "array") {
    return expr ? [implicitAxis ? axisOf(implicitAxis) : null] : [];
  }
  return expr.elements.flatMap((el) => {
    if (el.kind !== "object") return [];
    const field = (k: string) => el.entries.find((e) => e.key === k)?.value;
    const vector = field("step") ?? field("offset");
    if (vector) {
      if (vector.kind !== "array" || vector.elements.length !== 3) return [null];
      const moving = vector.elements.flatMap((v, i) =>
        v.kind === "number" && v.value === 0 ? [] : [i],
      );
      return [moving.length === 1 ? (["x", "y", "z"] as const)[moving[0]!]! : null];
    }
    const axis = field("axis");
    if (!axis) return [implicitAxis ? axisOf(implicitAxis) : null];
    const errs: Diagnostic[] = [];
    const read = readSignedAxis(axis, errs);
    return [read ? axisOf(read) : null];
  });
}

/** The index along each dimension of the `copy`th repetition; the last dimension runs fastest. */
export function dimensionIndices(copy: number, counts: number[]): number[] {
  const out = counts.map(() => 0);
  let rest = copy;
  for (let d = counts.length - 1; d >= 0; d--) {
    out[d] = rest % counts[d]!;
    rest = Math.floor(rest / counts[d]!);
  }
  return out;
}

export function expandRepeatOffsets(
  dims: RepeatDimSpec[],
  size: Vec,
  env: EvalEnv,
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
  const perDim = dims.map((d) => d.offsetsFor(size, env, errors));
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
