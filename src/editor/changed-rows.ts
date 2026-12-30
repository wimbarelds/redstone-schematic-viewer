// What is different between the rows of a slice in two versions of a text, cell by cell.
import type { Part } from "./changes";

/** A cell, with the bar before it. */
interface Cell extends Part {
  text: string;
  /** Where what is in it starts. */
  from: number;
}
interface Row {
  cells: Cell[];
  marks: Part[];
}
/** Rows that belong together, of which each has its counterpart or none. */
export interface RowChanges {
  before: Row[];
  after: Row[];
}

export const isRow = (line: string) => /^\s*\|.*\|/.test(line);

/** Reads the cells of a line that starts at `start` in the text. */
export function readRow(line: string, start: number): Row {
  const cells = [...line.matchAll(/\|([^|#]*)(?=\|)/g)].map(({ 0: all, 1: inside, index }) => {
    const text = inside.trim();
    return {
      text,
      start: start + index,
      end: start + index + all.length,
      from: start + index + 1 + inside.indexOf(text),
    };
  });
  return { cells, marks: [] };
}

/** What is in a row, without the empty cells around it, as those come and go with the size of the slice. */
const contentOf = ({ cells }: Row) =>
  cells
    .map(({ text }) => text)
    .join("|")
    .replace(/^(\.\|)+|(\|\.)+$/g, "");

type Pairs = Array<[number, number]>;

/** Finds the counterparts of rows: first those with the same blocks, then the ones between these in order. */
function pairRows(before: Row[], after: Row[], common: (a: string[], b: string[]) => Pairs) {
  const pairs: Pairs = [];
  let [i, j] = [0, 0];
  const same = common(before.map(contentOf), after.map(contentOf));
  for (const [nextI, nextJ] of [...same, [before.length, after.length] as const]) {
    while (i < nextI && j < nextJ) pairs.push([i++, j++]);
    if (nextI < before.length) pairs.push([nextI, nextJ]);
    [i, j] = [nextI + 1, nextJ + 1];
  }
  return pairs;
}

const widest = (rows: Row[]) => Math.max(0, ...rows.map(({ cells }) => cells.length));

/** Finds the counterparts of columns, by how much of what is in them is the same. */
function pairColumns(rows: Array<[Row, Row]>): Pairs {
  const [wide, wider] = [widest(rows.map(([a]) => a)), widest(rows.map(([, b]) => b))];
  if (wide === wider) return Array.from({ length: wide }, (_, i): [number, number] => [i, i]);
  // An empty cell says little about which column it is in. Any pair is better than none.
  const alike = (i: number, j: number) => {
    let sum = 0.001;
    for (const [a, b] of rows) {
      const text = a.cells[i]?.text;
      if (text !== undefined && text === b.cells[j]?.text) sum += text === "." ? 0.05 : 1;
    }
    return sum;
  };
  const best = Array.from({ length: wide + 1 }, () => new Float64Array(wider + 1));
  const isPair = Array.from({ length: wide }, () => new Uint8Array(wider));
  for (let i = wide - 1; i >= 0; i--)
    for (let j = wider - 1; j >= 0; j--) {
      const paired = best[i + 1][j + 1] + alike(i, j);
      const apart = Math.max(best[i + 1][j], best[i][j + 1]);
      isPair[i][j] = Number(paired >= apart);
      best[i][j] = Math.max(paired, apart);
    }
  const pairs: Pairs = [];
  for (let i = 0, j = 0; i < wide && j < wider;) {
    if (isPair[i][j]) pairs.push([i++, j++]);
    else if (best[i + 1][j] >= best[i][j + 1]) i++;
    else j++;
  }
  return pairs;
}

/** Marks one part after another, as one if they touch. */
function mark({ marks }: Row, { start, end }: Part) {
  const last = marks.at(-1);
  if (last?.end === start) last.end = end;
  else marks.push({ start, end });
}

/**
 * Marks the cells that are different, and the columns and rows that have no counterpart. The layers of a slice are
 * looked at together, as one with little in it does not tell which column is new.
 */
export function markRows(
  layers: RowChanges[],
  common: (a: string[], b: string[]) => Pairs,
  markWords: (before: string, after: string) => [Part[], Part[]],
) {
  const pairsOf = layers.map(({ before, after }) => pairRows(before, after, common));
  const together = layers.flatMap(({ before, after }, k) =>
    pairsOf[k].map(([i, j]): [Row, Row] => [before[i], after[j]]),
  );
  // All of it is new, or gone.
  if (!together.length) return;
  const columns = pairColumns(together);
  const [toAfter, toBefore] = [new Map(columns), new Map(columns.map(([i, j]) => [j, i]))];
  for (const [before, after] of together) {
    for (const [row, other, to, side] of [
      [before, after, toAfter, 0],
      [after, before, toBefore, 1],
    ] as const)
      for (const [at, cell] of row.cells.entries()) {
        const counterpart = other.cells[to.get(at) ?? -1];
        if (!counterpart) mark(row, cell);
        else if (counterpart.text !== cell.text) {
          const texts = side ? [counterpart.text, cell.text] : [cell.text, counterpart.text];
          for (const part of markWords(texts[0], texts[1])[side])
            mark(row, { start: cell.from + part.start, end: cell.from + part.end });
        }
      }
  }
  // Beside rows of which only some of it is marked, a new row would look as if nothing is new about it.
  for (const [k, { before, after }] of layers.entries())
    for (const [side, rows] of [before, after].entries()) {
      const known = new Set(pairsOf[k].map((pair) => pair[side]));
      for (const [i, row] of rows.entries())
        if (known.size && !known.has(i)) for (const cell of row.cells) mark(row, cell);
    }
}
