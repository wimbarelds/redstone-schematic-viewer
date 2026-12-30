// What is different between two versions of a text, line by line.

import { isRow, markRows, readRow } from "./changed-rows";

/** Part of a line, by where it is in its text. */
export interface Part {
  start: number;
  end: number;
}

export interface ChangedLine extends Part {
  kind: "same" | "removed" | "added";
  /** What changed in it, if it is much like the line that it took the place of. */
  marks: Part[];
}

export interface Hunk {
  /** The first line that changed, in the new text and from 1. */
  line: number;
  lines: ChangedLine[];
}

export interface Changes {
  hunks: Hunk[];
  /** There are lines of which only the spacing changed, as when a table is lined up again. These are not in the list. */
  respaced: boolean;
}

/** How many lines to show around what changed. */
const AROUND = 2;
/** With more than this to compare, everything between the first and the last change counts as changed. */
const MOST = 20_000_000;

/** What two lists have in common, in order, as pairs of indexes. */
function common(before: string[], after: string[]): Array<[number, number]> {
  let start = 0;
  let [endA, endB] = [before.length, after.length];
  while (start < endA && start < endB && before[start] === after[start]) start++;
  while (endA > start && endB > start && before[endA - 1] === after[endB - 1]) {
    endA--;
    endB--;
  }
  const pairs = Array.from({ length: start }, (_, i): [number, number] => [i, i]);
  const [rows, cols] = [endA - start, endB - start];
  if (rows * cols > 0 && rows * cols <= MOST) {
    // How long the longest list in common is from each place on.
    const wide = cols + 1;
    const longest = new Uint16Array((rows + 1) * wide);
    for (let i = rows - 1; i >= 0; i--)
      for (let j = cols - 1; j >= 0; j--)
        longest[i * wide + j] =
          before[start + i] === after[start + j]
            ? longest[(i + 1) * wide + j + 1] + 1
            : Math.max(longest[(i + 1) * wide + j], longest[i * wide + j + 1]);
    for (let i = 0, j = 0; i < rows && j < cols;) {
      if (before[start + i] === after[start + j]) pairs.push([start + i++, start + j++]);
      else if (longest[(i + 1) * wide + j] >= longest[i * wide + j + 1]) i++;
      else j++;
    }
  }
  for (let i = endA, j = endB; i < before.length;) pairs.push([i++, j++]);
  return pairs;
}

function linesOf(text: string): Part[] {
  let start = 0;
  return text.split("\n").map((line) => {
    const part = { start, end: start + line.length };
    start = part.end + 1;
    return part;
  });
}

/** A line without what is only there to line things up. What it is indented by stays. */
const plain = (line: string) => line.match(/^\s*/)![0] + line.trim().replace(/\s+/g, " ");

const wordsOf = (line: string) =>
  [...line.matchAll(/[\w-]+|[^\w\s]/g)].map(({ 0: word, index }) => ({ word, index }));

/** What is different in two pieces of text, for each of them. `isAlike` is whether that is less than half. */
function markWords(before: string, after: string) {
  const [one, two] = [wordsOf(before), wordsOf(after)];
  const pairs = common(
    one.map(({ word }) => word),
    two.map(({ word }) => word),
  );
  const others = (words: typeof one, side: 0 | 1): Part[] => {
    const same = new Set(pairs.map((pair) => pair[side]));
    return words
      .filter((_, i) => !same.has(i))
      .map(({ word, index }) => ({ start: index, end: index + word.length }));
  };
  const isAlike = pairs.length * 2 > Math.max(one.length, two.length);
  return { isAlike, marks: [others(one, 0), others(two, 1)] as [Part[], Part[]] };
}

/** Lines that were removed, with those that came in their place. */
interface Gap {
  removed: ChangedLine[];
  added: ChangedLine[];
}

/** Marks what is different in lines that are much like the ones that they took the place of. */
function markLines(before: string, after: string, { removed, added }: Gap) {
  for (const [k, a] of removed.entries()) {
    const b = added[k];
    if (!b) return;
    const { isAlike, marks } = markWords(before.slice(a.start, a.end), after.slice(b.start, b.end));
    if (!isAlike) continue;
    for (const [side, line] of [a, b].entries())
      line.marks = marks[side].map(({ start, end }) => ({
        start: line.start + start,
        end: line.start + end,
      }));
  }
}

/** Marks what is different in the layers of one slice. */
function markLayers(before: string, after: string, layers: Gap[]) {
  const read = (text: string, lines: ChangedLine[]) =>
    lines.map(({ start, end }) => readRow(text.slice(start, end), start));
  const rows = layers.map(({ removed, added }) => ({
    before: read(before, removed),
    after: read(after, added),
  }));
  markRows(rows, common, (one, two) => markWords(one, two).marks);
  for (const [k, { removed, added }] of layers.entries()) {
    for (const [i, line] of removed.entries()) line.marks = rows[k].before[i].marks;
    for (const [i, line] of added.entries()) line.marks = rows[k].after[i].marks;
  }
}

export function changesBetween(before: string, after: string): Changes {
  const [old, now] = [linesOf(before), linesOf(after)];
  const textOf = (text: string) => (part: Part) => text.slice(part.start, part.end);
  const pairs = common(old.map(textOf(before)).map(plain), now.map(textOf(after)).map(plain));
  const respaced = pairs.some(([i, j]) => textOf(before)(old[i]) !== textOf(after)(now[j]));

  const all: Array<{ at: number; line: ChangedLine }> = [];
  /** The layers so far of the slice that it is in. */
  let layers: Gap[] = [];
  const endSlice = () => {
    markLayers(before, after, layers);
    layers = [];
  };
  let [i, j] = [0, 0];
  for (const [nextI, nextJ] of [...pairs, [old.length, now.length] as const]) {
    const removed = old
      .slice(i, nextI)
      .map((part): ChangedLine => ({ ...part, kind: "removed", marks: [] }));
    const added = now
      .slice(j, nextJ)
      .map((part): ChangedLine => ({ ...part, kind: "added", marks: [] }));
    const inRow = (text: string) => (line: ChangedLine) => isRow(textOf(text)(line));
    const inOther = (text: string) => (line: ChangedLine) => !isRow(textOf(text)(line));
    const others = {
      removed: removed.filter(inOther(before)),
      added: added.filter(inOther(after)),
    };
    markLines(before, after, others);
    if (others.removed.length || others.added.length) endSlice();
    const rows = { removed: removed.filter(inRow(before)), added: added.filter(inRow(after)) };
    if (rows.removed.length || rows.added.length) layers.push(rows);
    // Between the layers of a slice are blank lines, and names for them.
    if (nextJ >= now.length || !/^\s*($|\||as\s|#)/.test(textOf(after)(now[nextJ]))) endSlice();
    all.push(...removed.map((line) => ({ at: j, line })));
    all.push(...added.map((line, k) => ({ at: j + k, line })));
    if (nextJ < now.length)
      all.push({ at: nextJ, line: { ...now[nextJ], kind: "same", marks: [] } });
    [i, j] = [nextI + 1, nextJ + 1];
  }

  const hunks: Hunk[] = [];
  const isNear = (at: number) =>
    all.slice(Math.max(0, at - AROUND), at + AROUND + 1).some(({ line }) => line.kind !== "same");
  let goesOn = false;
  for (const [index, { at, line }] of all.entries()) {
    if (!isNear(index)) {
      goesOn = false;
      continue;
    }
    if (!goesOn) hunks.push({ line: 0, lines: [] });
    goesOn = true;
    const hunk = hunks.at(-1)!;
    hunk.lines.push(line);
    if (line.kind !== "same") hunk.line ||= at + 1;
  }
  return { hunks, respaced };
}
