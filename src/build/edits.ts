// Changes to the text of a schematic for what is done in Build. Everything else in the text stays as it is written.
import {
  chainIn,
  type BranchNode,
  type ComposeBody,
  type ComposeItemNode,
  type DocumentNode,
  type SliceNode,
  type Span,
} from "../language/ast";
import {
  addLines,
  duplicateBuildItem,
  lineEndAt,
  lineStartAt,
  setInsertOption,
  splice,
} from "../language/ast-edit";
import { formatDocument } from "../language/format";
import type { Vec } from "../minecraft/blocks";
import { hasKey, optionOf, planeOf, readDegrees, readFlips, readNumber } from "./options";
import type { PartNode } from "./parts-model";

export interface GridCell {
  /** As it is written, such as "Rp:e2". A point is empty. */
  token: string;
  notes: number[];
}

export const EMPTY: GridCell = { token: ".", notes: [] };
export const isEmpty = ({ token }: GridCell) => token === ".";

/** The rows of every layer of a slice, all of them equally wide. */
export function gridOf(slice: SliceNode): GridCell[][][] {
  const wide = Math.max(1, ...slice.layers.flat().map(({ cells }) => cells.length));
  return slice.layers.map((layer) =>
    layer.map(({ cells }) =>
      Array.from({ length: wide }, (_, c) =>
        cells[c] ? { token: cells[c].raw, notes: cells[c].notes } : EMPTY,
      ),
    ),
  );
}

export const writeCell = ({ token, notes }: GridCell) =>
  token === "." ? token : [token, ...notes].join(" ");

/** Reads a cell as it is written in the text: a block, with the numbers of its notes after it. */
export function readCell(text: string): GridCell {
  const [token = ".", ...notes] = text.trim().split(/\s+(?![^{[]*[}\]])/);
  return { token: token || ".", notes: notes.map(Number).filter(Number.isInteger) };
}

/** Replaces the rows of layers, and lines up the columns if they were before. What comes after a row stays. */
function writeLayers(text: string, slice: SliceNode, grids: Map<number, GridCell[][]>): string {
  let next = text;
  for (const [k, grid] of [...grids].sort(([a], [b]) => b - a)) {
    const old = slice.layers[k]!;
    const rows = grid.map((row) => row.map(writeCell));
    const wide = rows[0]!.map((_, c) => Math.max(...rows.map((row) => row[c]!.length)));
    const lines = rows.map((row) => `| ${row.map((t, c) => t.padEnd(wide[c]!)).join(" | ")} |`);
    const pad = text.slice(lineStartAt(text, old[0]!.span.start), old[0]!.span.start);
    // From the last row to the first, so that the places of the others stay right.
    for (let r = Math.max(old.length, lines.length) - 1; r >= 0; r--) {
      const row = old[r]?.span;
      if (row && r < lines.length) next = splice(next, row.start, row.end, lines[r]!);
      else if (row) next = splice(next, lineStartAt(next, row.start), lineEndAt(next, row.end), "");
      else {
        const { end } = old.at(-1)!.span;
        const newline = next.indexOf("\n", end);
        const at = newline < 0 ? next.length : newline;
        next = splice(next, at, at, `\n${pad}${lines[r]}`);
      }
    }
  }
  return formatDocument(text) === text ? formatDocument(next) : next;
}

export type CellChange = (cell: GridCell & { row: number; col: number }) => GridCell;

/** By how much a slice grows on each side: rows at the top and bottom, columns at the left and right. Less than 0 is smaller. */
export interface Growth {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface CellEdit {
  text: string;
  growth: Growth;
}

const SIDES = ["top", "bottom", "left", "right"] as const;

/** How many rows or columns are of no use on each side, in all layers, now that the last block there is gone. */
function unused(before: GridCell[][][], after: GridCell[][][]): Growth {
  const [tall, wide] = [after[0]!.length, after[0]![0]!.length];
  const none: Growth = { top: 0, bottom: 0, left: 0, right: 0 };
  // The layers can have more or fewer rows than others, and then these stay.
  const isEven = after.every((grid) => grid.length === tall);
  const count = { ...none };
  for (const side of SIDES) {
    const isRow = side === "top" || side === "bottom";
    const most = isRow ? tall : wide;
    if (isRow && !isEven) continue;
    const isFree = (grids: GridCell[][][], step: number) => {
      const at = side === "top" || side === "left" ? step : most - 1 - step;
      return grids.every((grid) =>
        isRow ? grid[at]!.every(isEmpty) : grid.every((row) => isEmpty(row[at]!)),
      );
    };
    // Room that was there before is there for a reason.
    if (isFree(before, 0)) continue;
    while (count[side] < most && isFree(after, count[side])) count[side]++;
    // Nothing is left in it.
    if (count[side] === most) return none;
  }
  return count;
}

/**
 * Changes cells of a layer, by their row and column. These can be outside of the slice, one step or more: it then
 * grows, but only if something ends up there. A side that the last block is taken from goes. All of its layers stay
 * equally wide.
 */
export function setCells(
  text: string,
  slice: SliceNode,
  layer: number,
  places: Array<[row: number, col: number]>,
  change: CellChange,
): CellEdit {
  const grids = gridOf(slice);
  const grid = grids[layer]!;
  const wide = grid[0]!.length;
  const changed = places.map(([row, col]) => {
    const cell = change({ ...(grid[row]?.[col] ?? EMPTY), row, col });
    return { row, col, cell };
  });
  const filled = changed.filter(({ cell }) => !isEmpty(cell));
  const furthest = (list: number[]) => Math.max(0, ...list);
  const growth: Growth = {
    top: furthest(filled.map(({ row }) => -row)),
    bottom: furthest(filled.map(({ row }) => row - grid.length + 1)),
    left: furthest(filled.map(({ col }) => -col)),
    right: furthest(filled.map(({ col }) => col - wide + 1)),
  };
  const empty = (count: number) => Array.from({ length: count }, () => EMPTY);
  const width = growth.left + wide + growth.right;
  const emptyRows = (count: number) => Array.from({ length: count }, () => empty(width));
  const grown = grids.map((rows) => [
    ...emptyRows(growth.top),
    ...rows.map((row) => [...empty(growth.left), ...row, ...empty(growth.right)]),
    ...emptyRows(growth.bottom),
  ]);
  const before = grown.map((rows) => rows.map((row) => [...row]));
  for (const { row, col, cell } of changed) {
    const line = grown[layer]![row + growth.top];
    if (line && col + growth.left in line) line[col + growth.left] = cell;
  }
  const less = unused(before, grown);
  const fitted = grown.map((rows) =>
    rows
      .slice(less.top, rows.length - less.bottom)
      .map((row) => row.slice(less.left, row.length - less.right)),
  );
  const isOther = SIDES.some((side) => growth[side] || less[side]);
  for (const side of SIDES) growth[side] -= less[side];
  const touched = [...fitted.entries()].filter(([k]) => isOther || k === layer);
  return { text: writeLayers(text, slice, new Map(touched)), growth };
}

/** Puts an empty row or column in front of another one, in all layers of a slice. */
export function insertLine(
  text: string,
  slice: SliceNode,
  what: "row" | "column",
  index: number,
): string {
  const grids = gridOf(slice).map((grid) =>
    what === "row"
      ? grid.toSpliced(index, 0, Array(grid[0]!.length).fill(EMPTY))
      : grid.map((row) => row.toSpliced(index, 0, EMPTY)),
  );
  return writeLayers(text, slice, new Map(grids.entries()));
}

/** Takes rows or columns out of all layers of a slice. One of them always stays. */
export function removeLines(
  text: string,
  slice: SliceNode,
  what: "row" | "column",
  indexes: number[],
): string {
  const stays = (_: unknown, index: number) => !indexes.includes(index);
  const grids = gridOf(slice).map((grid) =>
    what === "row" ? grid.filter(stays) : grid.map((row) => row.filter(stays)),
  );
  if (grids.some((grid) => !grid[0]?.length)) return text;
  return writeLayers(text, slice, new Map(grids.entries()));
}

/**
 * How far cells have moved in a grid that got another size, as when that is undone: by what leaves the most cells
 * the same.
 */
export function shiftBetween(
  before: GridCell[][],
  after: GridCell[][],
): [row: number, col: number] {
  const by = [after.length - before.length, after[0]!.length - before[0]!.length] as const;
  const steps = (to: number) =>
    Array.from({ length: Math.abs(to) + 1 }, (_, i) => i * Math.sign(to));
  let best: [number, number] = [0, 0];
  let most = -1;
  for (const down of steps(by[0]))
    for (const right of steps(by[1])) {
      let same = 0;
      for (const [row, line] of before.entries())
        for (const [col, cell] of line.entries())
          if (!isEmpty(cell) && after[row + down]?.[col + right]?.token === cell.token) same++;
      if (same <= most) continue;
      most = same;
      best = [down, right];
    }
  return best;
}

/** Adds an empty layer after another one, of the same size. */
export function addLayer(text: string, slice: SliceNode, after: number): string {
  const old = slice.layers[after]!;
  const pad = text.slice(lineStartAt(text, old[0]!.span.start), old[0]!.span.start);
  const row = `${pad}|${" . |".repeat(old[0]!.cells.length)}`;
  const { end } = old.at(-1)!.span;
  const newline = text.indexOf("\n", end);
  const at = newline < 0 ? text.length : newline;
  const next = splice(text, at, at, `\n\n${old.map(() => row).join("\n")}`);
  return formatDocument(text) === text ? formatDocument(next) : next;
}

/** Takes out a layer with its label, if it has one of its own. */
export function removeLayer(text: string, slice: SliceNode, layer: number): string {
  if (slice.layers.length < 2) return text;
  const old = slice.layers[layer]!;
  const labels = slice.layerLabels ?? [];
  const label = labels.find(({ from }) => from === layer);
  // The label goes on to the next layer, if that has none.
  const isOnlyFor =
    label && (layer === slice.layers.length - 1 || labels.some(({ from }) => from === layer + 1));
  const first = isOnlyFor ? label.span.start : old[0]!.span.start;
  let start = lineStartAt(text, first);
  // With the blank lines before it, or after it for the first.
  while (/\n[ \t]*\n$/.test(text.slice(0, start))) start = text.lastIndexOf("\n", start - 2) + 1;
  let end = lineEndAt(text, old.at(-1)!.span.end);
  if (layer === 0) {
    start = lineStartAt(text, first);
    while (/^[ \t]*\n/.test(text.slice(end))) end = lineEndAt(text, end);
  }
  return splice(text, start, end, "");
}

/** Where the name that `as` gives goes, and what is there now. */
function placeOfLabel(text: string, item: ComposeItemNode) {
  const from = item.kind === "insert" ? item.target.span.end : item.span.start + item.kind.length;
  const line = text.slice(from, lineEndAt(text, from));
  const old = item.label ? line.match(/^\s*as\s+(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/) : null;
  return { from, end: from + (old?.[0].length ?? 0) };
}

/** Gives an item a name with `as`, or takes it away. */
export function renameItem(text: string, item: ComposeItemNode, name: string): string {
  const { from, end } = placeOfLabel(text, item);
  const clean = name.replace(/["\\\n\r]/g, "").trim();
  const target =
    item.kind === "insert" &&
    (item.target.kind === "string"
      ? item.target.value
      : item.target.kind === "ident"
        ? item.target.name
        : undefined);
  return splice(text, from, end, clean && clean !== target ? ` as "${clean}"` : "");
}

/**
 * Swaps an item with what is before or after it in the same build, subcomponent or branch of an `if`. That can be a whole
 * `if`. Also gives the new number of the item. Undefined if there is nothing on that side.
 */
export function moveItem(text: string, body: ComposeBody, index: number, by: -1 | 1) {
  const { items } = body;
  const item = items[index]!;
  const { when } = item;
  const next = items[index + by];
  if (!next) return undefined;
  let other: { span: Span } = next;
  let index2 = index + by;
  if (next.when !== when) {
    // Is it in an `if` beside the item, or outside of the branch?
    const chain = next.when && chainIn(body, next.when, when);
    if (!chain || chain[0]!.within !== when) return undefined;
    const span = { ...chain[0]!.span, end: chain.at(-1)!.span.end };
    other = { span };
    const inside = items.filter((one) => one.span.start > span.start && one.span.end <= span.end);
    index2 = index + by * inside.length;
  }
  const [a, b] = by < 0 ? [other, item] : [item, other];
  return { text: swap(text, a, b), index: index2 };
}

function swap(text: string, a: { span: Span }, b: { span: Span }) {
  const [aStart, aEnd] = linesOf(text, a.span);
  const [bStart, bEnd] = linesOf(text, b.span);
  const whole = (lines: string) => (lines.endsWith("\n") ? lines : `${lines}\n`);
  const next =
    whole(text.slice(bStart, bEnd)) + text.slice(aEnd, bStart) + whole(text.slice(aStart, aEnd));
  return splice(
    text,
    aStart,
    bEnd,
    text.slice(bStart, bEnd).endsWith("\n") ? next : next.trimEnd(),
  );
}

const linesOf = (text: string, { start, end }: Span) =>
  [lineStartAt(text, start), lineEndAt(text, end)] as const;

/** When what is in a branch of an `if` is placed, in words. */
export function conditionOf(text: string, branch: BranchNode): string {
  const read = ({ condition }: BranchNode) =>
    condition ? text.slice(condition.span.start, condition.span.end) : "";
  const not = (written: string) => (/^[\w.-]+$/.test(written) ? written : `(${written})`);
  const own = [...branch.before.map((one) => `not ${not(read(one))}`), read(branch)];
  return [branch.within && conditionOf(text, branch.within), ...own].filter(Boolean).join(" and ");
}

/** Puts a copy of an item after it, moved along x if it has a place of its own. */
export function duplicateItem(text: string, item: ComposeItemNode, alongX = 0) {
  const moved = (alongX && shiftItem(text, item, [alongX, 0, 0])) || text;
  const [start, end] = linesOf(text, item.span);
  // Only its own lines are longer now, so they are what the copy should be.
  const copy = moved.slice(start, end + moved.length - text.length);
  const doubled = duplicateBuildItem(text, item.span);
  const ends = text.slice(start, end).endsWith("\n") ? "" : "\n";
  const from = end + ends.length;
  return splice(doubled, from, from + end - start + ends.length, copy + ends);
}

/** Moves an item from where `at:` puts it. Undefined if something else sets its place. */
export function shiftItem(text: string, item: ComposeItemNode, by: Vec): string | undefined {
  if (hasKey(item.options, "offset")) return undefined;
  const at = optionOf(item.options, "at");
  if (at && (at.kind !== "array" || at.elements.length !== 3)) return undefined;
  const written = by.map((step, axis) => {
    const node = at?.kind === "array" ? at.elements[axis]! : undefined;
    const number = node ? readNumber(node) : 0;
    if (number !== undefined) return String(number + step);
    const formula = text.slice(node!.span.start, node!.span.end);
    if (!step) return formula;
    // Adds it to a number that is added already.
    const [end, sign, count] = formula.match(/\s+([+-])\s+(\d+)$/) ?? [];
    if (end && !/[?<>=&|]/.test(formula)) {
      const sum = Number(sign + count!) + step;
      const start = formula.slice(0, -end.length);
      return sum ? `${start} ${sum < 0 ? "-" : "+"} ${Math.abs(sum)}` : start;
    }
    // Only sums and products come before what is added.
    const whole = /[?<>=&|]/.test(formula) ? `(${formula})` : formula;
    return `${whole} ${step < 0 ? "-" : "+"} ${Math.abs(step)}`;
  });
  return setInsertOption(text, item, "at", `[${written.join(", ")}]`);
}

/** Puts lines in as a new item, at the end of a subcomponent or of the build. */
export function addItem(
  text: string,
  doc: DocumentNode,
  into: PartNode | undefined,
  lines: string[],
) {
  const sub = into?.defines?.kind === "subcomponent" ? into.defines : undefined;
  return addLines(text, doc, sub, lines);
}

/** Where a new symbol goes: after the last one, lined up with it, or in a legend of its own above what uses it. */
export function addSymbol(text: string, doc: DocumentNode, symbol: string, block: string): string {
  const last = doc.legend.at(-1);
  if (last) {
    const start = lineStartAt(text, last.span.start);
    const pad = text.slice(start, last.span.start);
    const written = text.slice(last.span.start, last.blockIdSpan.start).replace(/=\s*$/, "").length;
    const newline = text.indexOf("\n", last.span.end);
    const at = newline < 0 ? text.length : newline;
    const next = splice(
      text,
      at,
      at,
      `\n${pad}${symbol.padEnd(Math.max(written, symbol.length + 1))}= ${block}`,
    );
    return formatDocument(text) === text ? formatDocument(next) : next;
  }
  const users = [
    ...doc.slices,
    ...doc.shapes,
    ...doc.subcomponents,
    ...(doc.build ? [doc.build] : []),
  ];
  const first = Math.min(text.length, ...users.map(({ span }) => span.start));
  const at = lineStartAt(text, first);
  return splice(text, at, at, `legend:\n  ${symbol} = ${block}\n\n`);
}

/** Adds a note with the next number, after the others or at the end of the text. */
export function addNote(
  text: string,
  doc: DocumentNode,
  note: string,
): { text: string; number: number } {
  const number = Math.max(0, ...doc.notes.map((one) => one.number)) + 1;
  const last = doc.notes.at(-1);
  if (last) {
    const start = lineStartAt(text, last.span.start);
    const pad = text.slice(start, last.span.start);
    const newline = text.indexOf("\n", last.span.end);
    const at = newline < 0 ? text.length : newline;
    return { text: splice(text, at, at, `\n${pad}${number} = ${note}`), number };
  }
  const heading = /^notes[ \t]*:.*$/im.exec(text);
  if (heading) {
    const at = heading.index + heading[0].length;
    return { text: splice(text, at, at, `\n  ${number} = ${note}`), number };
  }
  return { text: `${text.trimEnd()}\n\nnotes:\n  ${number} = ${note}\n`, number };
}

/** By how much something grows at its low and at its high end, along x, y and z. */
type Grown = Array<[low: number, high: number]>;

/** How the turns and mirrors of an item change where it grows. Undefined if those are not written out. */
function turned(grown: Grown, item: ComposeItemNode): Grown | undefined {
  const option = (key: string) => item.options?.entries.find((e) => e.key === key)?.value;
  const degrees = readDegrees(option("rotate"));
  const flips = readFlips(option("flip"));
  if (degrees === undefined || !flips) return undefined;
  let [x, y, z] = grown as [Grown[0], Grown[0], Grown[0]];
  // A quarter turn puts what was at the far end of z at the low end of x.
  for (let i = 0; i < degrees; i += 90) [x, z] = [[z[1], z[0]], x];
  if (flips.has("x")) x = [x[1], x[0]];
  if (flips.has("z")) z = [z[1], z[0]];
  return [x, y, z];
}

/**
 * Moves what places a slice, after it got another size, so that the blocks that it had stay where they were. `doc` is the text
 * as it is now. In a stack the order sets the places, so nothing moves there.
 */
export function keepPlace(text: string, doc: DocumentNode, slice: SliceNode, growth: Growth) {
  const { top, bottom, left, right } = growth;
  const plane = planeOf(slice);
  const grown: Grown =
    plane === "xz"
      ? [
          [left, right],
          [0, 0],
          [top, bottom],
        ]
      : plane === "zy"
        ? [
            [0, 0],
            [bottom, top],
            [left, right],
          ]
        : [
            [left, right],
            [bottom, top],
            [0, 0],
          ];
  const containers = [...doc.subcomponents, ...(doc.build ? [doc.build] : [])];
  const items = containers
    .filter(({ items: all, options }) => all.length > 1 && !hasKey(options, "stack"))
    .flatMap((container) => container.items)
    .filter((item) =>
      item.kind === "insert"
        ? slice.name !== undefined &&
          item.target.kind === "string" &&
          item.target.value === slice.name
        : item.span.start === slice.span.start,
    )
    .sort((a, b) => b.span.start - a.span.start);
  let next = text;
  for (const item of items) {
    const by = turned(grown, item)?.map(([low]) => low);
    if (!by?.some(Boolean)) continue;
    const moved = shiftItem(next, item, [-by[0]!, -by[1]!, -by[2]!]);
    if (!moved) continue;
    // Back at the start, where it is without being told so.
    const at = optionOf(item.options, "at");
    const isBack =
      at?.kind === "array" && at.elements.every((node, axis) => readNumber(node) === by[axis]);
    next = isBack ? setInsertOption(next, item, "at", null) : moved;
  }
  return next;
}
