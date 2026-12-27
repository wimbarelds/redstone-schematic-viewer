// What the keys of the editor do to the text, for one or more selections at once.

/** `head` is the end that moves: the caret. */
export interface Selection {
  anchor: number;
  head: number;
}

export interface Change {
  start: number;
  end: number;
  text: string;
}

export interface Edit {
  /** In order, without overlap. */
  changes: Change[];
  /** What is selected in the new text. The last one is where the caret of the browser is. */
  selections: Selection[];
}

export const INDENT = "  ";

const from = ({ anchor, head }: Selection) => Math.min(anchor, head);
const to = ({ anchor, head }: Selection) => Math.max(anchor, head);
export const caret = (at: number): Selection => ({ anchor: at, head: at });

export function applyChanges(text: string, changes: Change[]): string {
  let out = "";
  let at = 0;
  for (const change of changes) {
    out += text.slice(at, change.start) + change.text;
    at = change.end;
  }
  return out + text.slice(at);
}

/** Where an offset ends up after changes. What is inserted right at it goes in front of it. */
function shift(offset: number, changes: Change[]): number {
  let by = 0;
  for (const { start, end, text } of changes) {
    if (start > offset) break;
    if (offset < end) return start + by + Math.min(offset - start, text.length);
    by += text.length - (end - start);
  }
  return offset + by;
}

const moved = (changes: Change[], selections: Selection[]): Edit => ({
  changes,
  selections: selections.map(({ anchor, head }) => ({
    anchor: shift(anchor, changes),
    head: shift(head, changes),
  })),
});

/** Joins selections that overlap, and carets in the same place. The last one stays the last. */
export function merge(selections: Selection[]): Selection[] {
  const last = selections.at(-1);
  const sorted = [...selections].sort((a, b) => from(a) - from(b) || to(a) - to(b));
  const out: Array<{ selection: Selection; last: boolean }> = [];
  for (const selection of sorted) {
    const isLast = selection === last;
    const prev = out.at(-1);
    const end = prev ? to(prev.selection) : -1;
    const touches =
      from(selection) < end ||
      (prev && from(selection) === end && isCaret(selection, prev.selection));
    if (!prev || !touches) {
      out.push({ selection, last: isLast });
      continue;
    }
    const [start, stop] = [from(prev.selection), Math.max(end, to(selection))];
    const { anchor, head } = prev.selection;
    prev.selection = head < anchor ? { anchor: stop, head: start } : { anchor: start, head: stop };
    prev.last ||= isLast;
  }
  return out.sort((a, b) => +a.last - +b.last).map(({ selection }) => selection);
}
const isCaret = (...all: Selection[]) => all.some(({ anchor, head }) => anchor === head);

/** Puts text in place of every selection: the same for all, or one of its own for each from the top. */
export function insert(selections: Selection[], text: string | string[]): Edit {
  const sorted = [...selections].sort((a, b) => from(a) - from(b));
  const changes = sorted.map((s, i) => ({
    start: from(s),
    end: to(s),
    text: typeof text === "string" ? text : text[i],
  }));
  return { changes, selections: merge(selections.map((s) => caret(shift(to(s), changes)))) };
}

const isWord = (ch: string | undefined) => ch !== undefined && /[\w-]/.test(ch);

/** One step from an offset: a character, or to the end of the word in that direction. */
function step(text: string, at: number, by: -1 | 1, word: boolean): number {
  const next = (i: number) => (by < 0 ? text[i - 1] : text[i]);
  if (next(at) === undefined) return at;
  if (!word) {
    const pair = by < 0 ? text.slice(at - 2, at) : text.slice(at, at + 2);
    return at + by * (/^[\uD800-\uDBFF][\uDC00-\uDFFF]$/.test(pair) ? 2 : 1);
  }
  let i = at;
  while (/[^\S\n]/.test(next(i) ?? "")) i += by;
  if (next(i) === "\n") return i === at ? i + by : i;
  const kind = isWord(next(i));
  while (next(i) !== undefined && /\S/.test(next(i)) && isWord(next(i)) === kind) i += by;
  return i;
}

/** Backspace and delete, of a character or a word. */
export function erase(text: string, selections: Selection[], by: -1 | 1, word: boolean): Edit {
  const wider = selections.map((s) =>
    s.anchor === s.head ? { anchor: s.head, head: step(text, s.head, by, word) } : s,
  );
  return insert(merge(wider), "");
}

const lineStart = (text: string, at: number) => text.lastIndexOf("\n", at - 1) + 1;
const lineEnd = (text: string, at: number) => {
  const end = text.indexOf("\n", at);
  return end < 0 ? text.length : end;
};

export type Move = "left" | "right" | "up" | "down" | "home" | "end";

/** Moves every caret, or with `extend` only the end of the selection that moves. */
export function move(
  text: string,
  selections: Selection[],
  where: Move,
  { word = false, extend = false } = {},
): Selection[] {
  const next = (s: Selection): number => {
    const { head } = s;
    const start = lineStart(text, head);
    const end = lineEnd(text, head);
    const inLine = (line: number) => Math.min(line + head - start, lineEnd(text, line));
    switch (where) {
      case "left":
        return s.anchor !== head && !extend && !word ? from(s) : step(text, head, -1, word);
      case "right":
        return s.anchor !== head && !extend && !word ? to(s) : step(text, head, 1, word);
      case "up":
        return start === 0 ? 0 : inLine(lineStart(text, start - 1));
      case "down":
        return end === text.length ? end : inLine(end + 1);
      case "home": {
        const first = start + text.slice(start, end).search(/\S|$/);
        return head === first ? start : first;
      }
      case "end":
        return end;
    }
  };
  return merge(
    selections.map((s) => {
      const head = next(s);
      return { anchor: extend ? s.anchor : head, head };
    }),
  );
}

export function wordAt(text: string, at: number): Selection | undefined {
  let start = at;
  let end = at;
  while (isWord(text[start - 1])) start--;
  while (isWord(text[end])) end++;
  return start === end ? undefined : { anchor: start, head: end };
}

/**
 * Selects the word at each caret, or else the next place with the same text as well. `whole` finds only whole
 * words, for a selection that was made from a caret.
 */
export function selectNext(text: string, selections: Selection[], whole: boolean): Selection[] {
  if (selections.some((s) => s.anchor === s.head))
    return merge(selections.map((s) => (s.anchor === s.head ? (wordAt(text, s.head) ?? s) : s)));
  const last = selections.at(-1)!;
  const wanted = text.slice(from(last), to(last));
  const taken = new Set(selections.map(from));
  const fits = (at: number) =>
    !taken.has(at) && !(whole && (isWord(text[at - 1]) || isWord(text[at + wanted.length])));
  const search = (start: number, end: number) => {
    for (
      let at = text.indexOf(wanted, start);
      at >= 0 && at < end;
      at = text.indexOf(wanted, at + 1)
    )
      if (fits(at) && !selections.some((s) => at < to(s) && at + wanted.length > from(s)))
        return at;
    return -1;
  };
  const below = search(to(last), text.length);
  const found = below >= 0 ? below : search(0, to(last));
  return found < 0 ? selections : [...selections, { anchor: found, head: found + wanted.length }];
}

/** The lines that selections are on, as one block for those that are next to each other. */
function blocksOf(text: string, selections: Selection[]) {
  const blocks: Array<{ start: number; end: number }> = [];
  for (const s of [...selections].sort((a, b) => from(a) - from(b))) {
    const start = lineStart(text, from(s));
    // A selection up to the start of a line does not have that line.
    const stop = to(s) > from(s) && to(s) === lineStart(text, to(s)) ? to(s) - 1 : to(s);
    const end = lineEnd(text, stop);
    const prev = blocks.at(-1);
    if (prev && start <= prev.end + 1) prev.end = Math.max(prev.end, end);
    else blocks.push({ start, end });
  }
  return blocks;
}

function linesOf(text: string, selections: Selection[]) {
  return blocksOf(text, selections).flatMap(({ start, end }) => {
    let at = start;
    return text
      .slice(start, end)
      .split("\n")
      .map((line) => {
        const its = { start: at, line, indent: line.search(/\S|$/) };
        at += line.length + 1;
        return its;
      });
  });
}

const isBlank = ({ line }: { line: string }) => !line.trim();

/** Tab with more than one line selected. */
export function indent(text: string, selections: Selection[]): Edit {
  const lines = linesOf(text, selections).filter((line) => !isBlank(line));
  const changes = lines.map(({ start }) => ({ start, end: start, text: INDENT }));
  return moved(changes, selections);
}

export function outdent(text: string, selections: Selection[]): Edit {
  const changes = linesOf(text, selections).flatMap(({ start, line }) => {
    const extra = line.match(/^(\t| {1,2})/)?.[0].length ?? 0;
    return extra ? [{ start, end: start + extra, text: "" }] : [];
  });
  return moved(changes, selections);
}

/** Makes comments of all the lines, or lines of all the comments. */
export function toggleComment(text: string, selections: Selection[]): Edit {
  const all = linesOf(text, selections);
  const lines = all.some((line) => !isBlank(line)) ? all.filter((line) => !isBlank(line)) : all;
  const isComment = lines.every(({ line, indent }) => line[indent] === "#");
  // In line with each other, so that what is nested still looks like it.
  const column = Math.min(...lines.map((line) => line.indent));
  const changes = lines.map(({ start, line, indent }) => {
    if (!isComment) return { start: start + column, end: start + column, text: "# " };
    const at = start + indent;
    return { start: at, end: at + (line[indent + 1] === " " ? 2 : 1), text: "" };
  });
  return moved(changes, selections);
}

/** Swaps the lines with the one above or below them. */
export function moveLines(text: string, selections: Selection[], by: -1 | 1): Edit | undefined {
  const blocks = blocksOf(text, selections);
  if (by < 0 ? blocks[0].start === 0 : blocks.at(-1)!.end === text.length) return undefined;
  const changes: Change[] = [];
  const shifts = blocks.map(({ start, end }) => {
    const other = by < 0 ? lineStart(text, start - 1) : end + 1;
    const otherEnd = lineEnd(text, other);
    const [line, lines] = [text.slice(other, otherEnd), text.slice(start, end)];
    changes.push(
      by < 0
        ? { start: other, end, text: `${lines}\n${line}` }
        : { start, end: otherEnd, text: `${line}\n${lines}` },
    );
    return { start, end, by: by * (line.length + 1) };
  });
  // One line between two blocks can be next to both.
  if (changes.some((change, i) => i > 0 && change.start < changes[i - 1].end)) return undefined;
  const go = (at: number) => {
    const block = shifts.find(({ start, end }) => at >= start && at <= end + 1);
    return Math.min(at + (block?.by ?? 0), text.length);
  };
  return {
    changes,
    selections: selections.map((s) => ({ anchor: go(s.anchor), head: go(s.head) })),
  };
}

/** Repeats the lines, and selects the copy above or below. */
export function copyLines(text: string, selections: Selection[], by: -1 | 1): Edit {
  const blocks = blocksOf(text, selections);
  const changes = blocks.map(({ start, end }) => ({
    start: end,
    end,
    text: `\n${text.slice(start, end)}`,
  }));
  const go = (at: number) => {
    let offset = at;
    for (const { start, end } of blocks)
      if (start <= at && (at > end || by > 0)) offset += end - start + 1;
    return offset;
  };
  return {
    changes,
    selections: selections.map((s) => ({ anchor: go(s.anchor), head: go(s.head) })),
  };
}

/** The least that makes one text out of the other, with every caret on the line and column where it was. */
export function replaceText(text: string, next: string, selections: Selection[]): Edit {
  let start = 0;
  while (start < Math.min(text.length, next.length) && text[start] === next[start]) start++;
  let end = 0;
  const most = Math.min(text.length, next.length) - start;
  while (end < most && text.at(-1 - end) === next.at(-1 - end)) end++;
  const lines = next.split("\n");
  const go = (at: number) => {
    const line = Math.min(text.slice(0, at).split("\n").length, lines.length) - 1;
    const before = lines.slice(0, line).reduce((sum, { length }) => sum + length + 1, 0);
    return before + Math.min(at - lineStart(text, at), lines[line].length);
  };
  return {
    changes: [{ start, end: text.length - end, text: next.slice(start, next.length - end) }],
    selections: selections.map((s) => ({ anchor: go(s.anchor), head: go(s.head) })),
  };
}
