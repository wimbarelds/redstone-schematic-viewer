// Draws the lines of a shape over one another: `draw` adds an outline with its blocks, `punch` cuts one out.
import type { Diagnostic, ExprNode, ShapeStepNode } from "../ast";
import type { Cell } from "../cell";
import { EvalError, describeValue, evalExpr, type EvalEnv, type Value } from "../expr";
import {
  covers,
  markEdge,
  MAX_SIDE,
  polygon,
  READY_MADE,
  sizeOf,
  type Outline,
  type Point,
} from "../outlines";
import { getOpt, readKeyword } from "./options";
import type { Vec } from "./types";

export interface DrawnBlock {
  x: number;
  y: number;
  /** The block, or `air` where it was cleared. */
  cell: Cell;
}

export interface Drawing {
  /** All that was drawn and not punched out, with blocks or without. */
  outline: Outline;
  blocks: DrawnBlock[];
  /** Can it be pointed at, if it says so itself? */
  interactive?: boolean;
  /** Did any line of it have blocks? Without them it is an outline, for other shapes to draw. */
  hasBlocks: boolean;
}

/** A drawing with the line that each block comes from. */
export interface OwnDrawing extends Drawing {
  blocks: Array<DrawnBlock & { step: ShapeStepNode }>;
}

export interface DrawTools {
  /** What its formulas can use, for one of its copies. */
  envAt: (step: ShapeStepNode, copy: number) => EvalEnv;
  /** A shape by its name, which has reported it if there is none. */
  drawingOf: (step: ShapeStepNode, name: string, copy: number) => Drawing | null;
  /** Reads a block as `insert` does, or reports what is wrong with it. */
  cellOf: (written: string, node: ExprNode) => Cell | null;
  report: (message: string, node: Pick<ExprNode, "span">) => void;
  reportEval: (error: EvalError, step: ShapeStepNode) => void;
}

/** A block to place, `air` to clear, or undefined to leave as it is. */
type Paint = Cell | undefined;

export function drawSteps(steps: ShapeStepNode[], tools: DrawTools): OwnDrawing | null {
  const { report } = tools;
  let area: Outline | undefined;
  /** For each block of `area`: which of `used` was painted there, counted from 1. */
  let paint = new Int32Array();
  const used: Array<{ cell: Cell; step: ShapeStepNode }> = [];
  let hasBlocks = false;
  /** What everything without an `at` is centred on. */
  let first: Outline | undefined;
  /** Which copy of the line is being drawn, from 0. */
  let copy = 0;

  /** Makes room for another outline, or tells that there would be too much of it. */
  const grow = (to: Outline): boolean => {
    if (!area) {
      area = { ...to, cells: new Uint8Array(to.width * to.height) };
      paint = new Int32Array(to.width * to.height);
      return true;
    }
    const x = Math.min(area.x, to.x);
    const y = Math.min(area.y, to.y);
    const width = Math.max(area.x + area.width, to.x + to.width) - x;
    const height = Math.max(area.y + area.height, to.y + to.height) - y;
    if (width > MAX_SIDE || height > MAX_SIDE) return false;
    if (width === area.width && height === area.height) return true;
    const cells = new Uint8Array(width * height);
    const painted = new Int32Array(width * height);
    for (let row = 0; row < area.height; row++) {
      const from = row * area.width;
      const into = (area.y - y + row) * width + area.x - x;
      cells.set(area.cells.subarray(from, from + area.width), into);
      painted.set(paint.subarray(from, from + area.width), into);
    }
    area = { x, y, width, height, cells };
    paint = painted;
    return true;
  };

  const evaluate = (node: ExprNode, step: ShapeStepNode): Value | undefined => {
    try {
      return evalExpr(node, tools.envAt(step, copy));
    } catch (e) {
      if (!(e instanceof EvalError)) throw e;
      tools.reportEval(e, step);
      return undefined;
    }
  };

  const readPoints = (step: ShapeStepNode): Point[] | undefined => {
    const value = evaluate(step.target, step);
    if (value === undefined) return undefined;
    const isPoint = (point: Value): point is Point =>
      Array.isArray(point) && point.length === 2 && point.every((n) => Number.isFinite(n));
    if (!Array.isArray(value) || value.length < 2 || !value.every(isPoint)) {
      report(
        `Line ${step.span.line}: polygon needs a list of points, such as [[0, 0], [4, 0], [2, 3]].`,
        step.target,
      );
      return undefined;
    }
    const points = (value as Point[]).map(([x, y]): Point => [Math.round(x), Math.round(y)]);
    const sides = [0, 1].map((axis) => points.map((point) => point[axis]!));
    if (sides.some((all) => Math.max(...all) - Math.min(...all) >= MAX_SIDE)) {
      report(tooLarge(step), step.target);
      return undefined;
    }
    return points;
  };

  /** Where to put it: undefined for the middle, or null if that was written wrong. */
  const readAt = (step: ShapeStepNode): Point | undefined | null => {
    const node = getOpt(step.options, "at");
    if (!node) return undefined;
    const value = evaluate(node, step);
    if (value === undefined) return null;
    if (Array.isArray(value) && value.length === 2 && value.every((n) => Number.isFinite(n)))
      return [Math.round(value[0] as number), Math.round(value[1] as number)];
    report(
      `Line ${node.span.line}: at in a shape takes two numbers, for its place on the plane.`,
      node,
    );
    return null;
  };

  const place = (step: ShapeStepNode): Drawing | null => {
    const at = readAt(step);
    if (at === null) return null;
    if (step.polygonSpan) {
      const points = readPoints(step);
      const [dx, dy] = at ?? [0, 0];
      return points ? onlyOutline(polygon(points.map(([x, y]) => [x + dx, y + dy]))) : null;
    }
    const name = evaluate(step.target, step);
    if (name === undefined) return null;
    if (typeof name !== "string" || !name) {
      report(
        `Line ${step.span.line}: ${step.kind} needs the name of a shape, not ${describeValue(name)}.`,
        step.target,
      );
      return null;
    }
    const drawing = tools.drawingOf(step, name, copy);
    if (!drawing) return null;
    const { outline } = drawing;
    const middle = (from: number, room: number, size: number) =>
      from + Math.floor((room - size) / 2);
    const [x, y] = at ?? [
      first ? middle(first.x, first.width, outline.width) : 0,
      first ? middle(first.y, first.height, outline.height) : 0,
    ];
    return { ...drawing, outline: { ...outline, x, y } };
  };

  const readBlock = (node: ExprNode, step: ShapeStepNode): Paint => {
    // The parser has said what to write instead of `block: { fill, border }`.
    const value = node.kind === "object" ? undefined : evaluate(node, step);
    if (value === undefined) return undefined;
    if (typeof value === "string" && value) return tools.cellOf(value, node) ?? undefined;
    report(`Line ${node.span.line}: expected a block, not ${describeValue(value)}.`, node);
    return undefined;
  };

  /** The blocks for the inside and for the edge of what is drawn. */
  const readBlocks = (step: ShapeStepNode): { fill?: Paint; border?: Paint } => {
    const read = (key: string) => {
      const node = getOpt(step.options, key);
      if (node) hasBlocks = true;
      return node && readBlock(node, step);
    };
    const all = read("block");
    return { fill: read("fill") ?? all, border: read("border") ?? all };
  };

  const readJoined = (step: ShapeStepNode) => {
    const node = getOpt(step.options, "diagonals");
    const word = node && readKeyword(node);
    if (node && word !== "open" && word !== "joined")
      report(`Line ${node.span.line}: diagonals must be open or joined.`, node);
    return word === "joined";
  };

  /** How many times to draw it, one over another. The formulas of each can use `repeat-index`. */
  const readCopies = (step: ShapeStepNode): number => {
    const node = getOpt(step.options, "repeat");
    if (!node) return 1;
    // An `insert` also takes these, to say which way its copies go.
    const isWritten = node.kind !== "object" && node.kind !== "array";
    const value = isWritten ? evaluate(node, step) : NaN;
    if (value === undefined) return 1;
    if (typeof value === "number" && value >= 0 && value <= MAX_SIDE) return Math.floor(value);
    const given = isWritten
      ? `, not ${typeof value === "number" ? value : describeValue(value)}`
      : "";
    report(
      `Line ${node.span.line}: repeat in a shape takes one number, from 0 to ${MAX_SIDE}${given}. The other options can use repeat-index to make each copy different.`,
      node,
    );
    return 1;
  };

  const copies = steps.flatMap((step) => {
    const count = readCopies(step);
    // Without copies it still tells that this is a shape with blocks.
    if (count === 0) readBlocks(step);
    return Array.from({ length: count }, (_, index) => ({ step, index }));
  });
  for (const { step, index } of copies) {
    copy = index;
    if (step.kind === "punch" && !area) {
      report(`Line ${step.span.line}: there is nothing above this punch to cut a hole in.`, step);
      continue;
    }
    const drawn = place(step);
    const joined = readJoined(step);
    if (!drawn) continue;
    const { outline } = drawn;

    const brush = (cell: Paint) => {
      if (!cell) return undefined;
      used.push({ cell, step });
      return used.length;
    };
    const { x: left, y: top, width, height } = outline;
    if (step.kind === "draw") {
      first ??= outline;
      if (!grow(outline)) {
        report(tooLarge(step), step);
        return null;
      }
      const { fill, border } = readBlocks(step);
      const [inside, edge] = [brush(fill), brush(border)];
      /** The blocks that the drawn shape has itself, for where it is not given others. */
      const own = new Map<number, number | undefined>();
      if (!fill || !border) {
        const brushes = new Map<Cell, number | undefined>();
        for (const { x, y, cell } of drawn.blocks) {
          if (!brushes.has(cell)) brushes.set(cell, brush(cell));
          own.set(y * width + x, brushes.get(cell));
        }
        hasBlocks ||= drawn.hasBlocks;
      }
      const at = (x: number, y: number) => (y - area!.y) * area!.width + x - area!.x;
      const isEdge = new Uint8Array(outline.cells.length);
      if (fill !== border)
        markEdge(
          (x, y) => covers(outline, x, y),
          outline,
          joined,
          (x, y) => (isEdge[(y - top) * width + x - left] = 1),
        );
      for (let i = 0; i < outline.cells.length; i++) {
        if (!outline.cells[i]) continue;
        const index = at(left + (i % width), top + Math.floor(i / width));
        area!.cells[index] = 1;
        const chosen = (isEdge[i] ? edge : inside) ?? own.get(i);
        if (chosen !== undefined) paint[index] = chosen;
      }
      continue;
    }

    const hole = outline;
    const { x: areaX, y: areaY, width: areaWidth, height: areaHeight, cells } = area!;
    const each = (
      box: Omit<Outline, "cells">,
      change: (x: number, y: number, i: number) => void,
    ) => {
      for (
        let y = Math.max(box.y, areaY);
        y < Math.min(box.y + box.height, areaY + areaHeight);
        y++
      )
        for (
          let x = Math.max(box.x, areaX);
          x < Math.min(box.x + box.width, areaX + areaWidth);
          x++
        )
          change(x, y, (y - areaY) * areaWidth + x - areaX);
    };
    each(hole, (x, y, i) => {
      if (covers(hole, x, y)) cells[i] = paint[i] = 0;
    });
    const edge = brush(readBlocks(step).border);
    if (edge !== undefined) {
      const box = { x: left - 1, y: top - 1, width: width + 2, height: height + 2 };
      const around = new Set<number>();
      markEdge(
        (x, y) => !covers(hole, x, y),
        box,
        joined,
        (x, y) => around.add((y - box.y) * box.width + x - box.x),
      );
      // Only what is there can be the border of a hole.
      each(box, (x, y, i) => {
        if (cells[i] && around.has((y - box.y) * box.width + x - box.x)) paint[i] = edge;
      });
    }
  }

  const drawing = area && trimmed(area, paint, used);
  return drawing ? { ...drawing, hasBlocks } : null;
}

const onlyOutline = (outline: Outline): Drawing => ({ outline, blocks: [], hasBlocks: false });

const tooLarge = (step: ShapeStepNode) =>
  `Line ${step.span.line}: a shape can be ${MAX_SIDE} blocks wide and high at most.`;

/** Leaves out the rows and columns that nothing is left of, or gives null if that is all of them. */
function trimmed(
  area: Outline,
  paint: Int32Array,
  used: Array<{ cell: Cell; step: ShapeStepNode }>,
): Omit<OwnDrawing, "hasBlocks"> | null {
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -1, -1];
  const blocks: OwnDrawing["blocks"] = [];
  area.cells.forEach((is, i) => {
    if (!is) return;
    const [x, y] = [i % area.width, Math.floor(i / area.width)];
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
    if (paint[i]) blocks.push({ x, y, ...used[paint[i] - 1]! });
  });
  if (maxX < 0) return null;
  const [width, height] = [maxX - minX + 1, maxY - minY + 1];
  const cells = new Uint8Array(width * height);
  for (let row = 0; row < height; row++) {
    const from = (minY + row) * area.width + minX;
    cells.set(area.cells.subarray(from, from + width), row * width);
  }
  return {
    outline: { x: 0, y: 0, width, height, cells },
    blocks: blocks.map((block) => ({ ...block, x: block.x - minX, y: block.y - minY })),
  };
}

/** A ready-made shape, with its params checked. */
export function readyMadeDrawing(
  name: string,
  { size = 9, corner }: Record<string, Value>,
  span: Diagnostic["span"],
  report: (message: string) => void,
): Drawing | null {
  const fits = (value: Value | undefined, least: number): value is number =>
    typeof value === "number" && value >= least && value <= MAX_SIDE;
  const wrong = (param: string, takes: string, value: Value) => {
    const isPlain = typeof value === "number" || Array.isArray(value);
    const given = isPlain ? JSON.stringify(value).replaceAll(",", ", ") : describeValue(value);
    report(`Line ${span!.line}: "${param}" of "${name}" must be ${takes}, not ${given}.`);
    return null;
  };
  const sides = Array.isArray(size) ? size : [size, size];
  const [width, height] = sides;
  if (sides.length !== 2 || !fits(width, 1) || !fits(height, 1))
    return wrong("size", `a number from 1 to ${MAX_SIDE}, or two such as [9, 5]`, size);
  if (corner !== undefined && !fits(corner, 0))
    return wrong("corner", `a number from 0 to ${MAX_SIDE}`, corner);
  const whole = { width: Math.round(width), height: Math.round(height) };
  const { outline } = READY_MADE[name]!;
  return onlyOutline(outline(sizeOf({ ...whole, corner: corner && Math.round(corner) })));
}

/**
 * What is wrong with a corner that is larger than there is room for. A line with a formula is left alone, as it can
 * be right for other values of its params.
 */
export function cornerProblem(
  name: string,
  given: Array<{ key: string; value: ExprNode }>,
): string | undefined {
  const numbers = (key: "size" | "corner") => {
    const node = given.find((entry) => entry.key === key)?.value;
    const parts = node?.kind === "array" ? node.elements : node ? [node] : [];
    return parts.map((part) => (part.kind === "number" ? Math.round(part.value) : NaN));
  };
  const [cut] = numbers("corner");
  const [width, height] = numbers("size");
  const most = sizeOf({ width, height, corner: cut });
  return READY_MADE[name]!.params.includes("corner") && cut !== undefined && cut > most.corner
    ? `a corner of ${cut} is too large for ${most.width} by ${most.height} blocks (it can be ${most.corner} at most).`
    : undefined;
}

/** Where to put parts to see all of them: next to each other, in rows. */
export function spreadOut(sizes: Vec[]): Vec[] {
  const gap = 2;
  const depthOf = ([, high, deep]: Vec) => Math.max(high, deep) + gap;
  const area = sizes.reduce((sum, size) => sum + (size[0] + gap) * depthOf(size), 0);
  const longest = Math.max(...sizes.map(([wide]) => wide + gap), Math.sqrt(area) * 1.5);
  let [x, z, rowDepth] = [0, 0, 0];
  return sizes.map((size) => {
    if (x > 0 && x + size[0] + gap > longest) {
      z += rowDepth;
      x = rowDepth = 0;
    }
    const place: Vec = [x, 0, z];
    x += size[0] + gap;
    rowDepth = Math.max(rowDepth, depthOf(size));
    return place;
  });
}
