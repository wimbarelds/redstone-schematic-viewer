import { describe, expect, test } from "vite-plus/test";
import {
  applyChanges,
  copyLines,
  erase,
  indent,
  insert,
  merge,
  move,
  moveLines,
  outdent,
  replaceText,
  selectNext,
  toggleComment,
  type Edit,
  type Selection,
} from "./edits";

/** Reads "[" and "]" around each selection, with "|" at the end that has the caret, or for just a caret. */
function read(marked: string): [string, Selection[]] {
  const selections: Selection[] = [];
  let text = "";
  let open = -1;
  let first = false;
  for (let i = 0; i < marked.length; i++) {
    const ch = marked[i];
    if (ch === "[") {
      open = text.length;
      first = marked[i + 1] === "|";
      if (first) i++;
    } else if (ch === "]") {
      selections.push(
        first ? { anchor: text.length, head: open } : { anchor: open, head: text.length },
      );
      open = -1;
    } else if (ch === "|") selections.push({ anchor: text.length, head: text.length });
    else text += ch;
  }
  return [text, selections];
}
function write(text: string, selections: Selection[]) {
  const marks = selections.flatMap(({ anchor, head }) =>
    anchor === head
      ? [{ at: head, mark: "|" }]
      : anchor < head
        ? [
            { at: anchor, mark: "[" },
            { at: head, mark: "]" },
          ]
        : [
            { at: head, mark: "[|" },
            { at: anchor, mark: "]" },
          ],
  );
  let out = text;
  for (const { at, mark } of marks.sort((a, b) => b.at - a.at))
    out = out.slice(0, at) + mark + out.slice(at);
  return out;
}
const after = (marked: string, edit: (text: string, s: Selection[]) => Edit | undefined) => {
  const [text, selections] = read(marked);
  const result = edit(text, selections);
  return result && write(applyChanges(text, result.changes), result.selections);
};
const select = (marked: string, change: (text: string, s: Selection[]) => Selection[]) => {
  const [text, selections] = read(marked);
  return write(text, change(text, selections));
};

describe("several selections", () => {
  test("type and paste in all of them", () => {
    expect(after("[ab] [ab] |", (_, s) => insert(s, "xyz"))).toBe("xyz| xyz| xyz|");
    expect(after("| | |", (_, s) => insert(s, ["1", "22", "3"]))).toBe("1| 22| 3|");
  });

  test("erase characters, words and what is selected", () => {
    expect(after("ab| ab|", (t, s) => erase(t, s, -1, false))).toBe("a| a|");
    expect(after("|ab |ab", (t, s) => erase(t, s, 1, false))).toBe("|b |b");
    expect(after("x sticky-block| y", (t, s) => erase(t, s, -1, true))).toBe("x | y");
    expect(after("[ab] c|", (t, s) => erase(t, s, -1, false))).toBe("| |");
    expect(after("|ab", (t, s) => erase(t, s, -1, false))).toBe("|ab");
    // Two carets that end up in the same place become one.
    expect(after("a|b|", (t, s) => erase(t, s, -1, false))).toBe("|");
    expect(after("a😀|", (t, s) => erase(t, s, -1, false))).toBe("a|");
  });

  test("move together", () => {
    expect(select("[ab] [ab]", (t, s) => move(t, s, "right"))).toBe("ab| ab|");
    expect(select("[ab] [ab]", (t, s) => move(t, s, "left"))).toBe("|ab |ab");
    expect(select("|ab |cd", (t, s) => move(t, s, "right", { extend: true }))).toBe("[a]b [c]d");
    expect(select("a bc| d", (t, s) => move(t, s, "left", { word: true }))).toBe("a |bc d");
    expect(select("  ab|\ncd|", (t, s) => move(t, s, "home"))).toBe("  |ab\n|cd");
    expect(select("  |ab", (t, s) => move(t, s, "home"))).toBe("|  ab");
    expect(select("abcd|\nab", (t, s) => move(t, s, "down"))).toBe("abcd\nab|");
    expect(select("ab\na|b", (t, s) => move(t, s, "up"))).toBe("a|b\nab");
  });

  test("become one when they meet, and keep the last one last", () => {
    const [a, b, c] = [
      { anchor: 0, head: 3 },
      { anchor: 2, head: 5 },
      { anchor: 8, head: 8 },
    ];
    expect(merge([c, a, b])).toEqual([c, { anchor: 0, head: 5 }]);
    expect(merge([c, { ...c }])).toEqual([c]);
    // Next to each other is not the same as overlapping.
    expect(merge([a, { anchor: 3, head: 5 }])).toHaveLength(2);
  });
});

describe("the next place with the same text", () => {
  const next = (marked: string, whole = false) =>
    select(marked, (text, selections) => selectNext(text, selections, whole));

  test("starts with the word at the caret", () => {
    expect(next("a sticky-bl|ock b")).toBe("a [sticky-block] b");
    expect(next("a | b")).toBe("a | b");
  });
  test("adds one at a time, and goes on from the top", () => {
    expect(next("S [S] S")).toBe("S [S] [S]");
    const [text] = read("S S S");
    let selections = [{ anchor: 2, head: 3 }];
    for (let i = 0; i < 4; i++) selections = selectNext(text, selections, true);
    expect(selections.map((s) => s.anchor)).toEqual([2, 4, 0]);
  });
  test("finds whole words only, if it started from one", () => {
    expect(next("| [S] | Ss | S:e |".replaceAll("|", "/"), true)).toBe("/ [S] / Ss / [S]:e /");
    expect(next("[S] Ss S", false)).toBe("[S] [S]s S");
  });
});

describe("lines", () => {
  test("indent and outdent, without the line that a selection only touches", () => {
    expect(after("[a\n\n  b\n]c", indent)).toBe("  [a\n\n    b\n]c");
    expect(after("  [a\n b\n]  c", outdent)).toBe("[a\nb\n]  c");
    expect(after("  a|", outdent)).toBe("a|");
    expect(after("|a", outdent)).toBe("|a");
  });

  test("become comments and back, in line with each other", () => {
    const commented = after("  a[b\n    c\n\n  d]", toggleComment);
    expect(commented).toBe("  # a[b\n  #   c\n\n  # d]");
    expect(after(commented!, toggleComment)).toBe("  a[b\n    c\n\n  d]");
    expect(after("#a|", toggleComment)).toBe("a|");
    expect(after("[# a\nb]", toggleComment)).toBe("# [# a\n# b]");
  });

  test("move up and down, up to the ends", () => {
    expect(after("a\n[b\nc]\nd", (t, s) => moveLines(t, s, -1))).toBe("[b\nc]\na\nd");
    expect(after("a\n[b\nc]\nd", (t, s) => moveLines(t, s, 1))).toBe("a\nd\n[b\nc]");
    expect(after("a|\nb", (t, s) => moveLines(t, s, -1))).toBeUndefined();
    expect(after("a\nb|", (t, s) => moveLines(t, s, 1))).toBeUndefined();
    expect(after("a|\nb\nc|\nd", (t, s) => moveLines(t, s, 1))).toBe("b\na|\nd\nc|");
  });

  test("are copied, with the copy selected", () => {
    expect(after("a|b\nc", (t, s) => copyLines(t, s, 1))).toBe("ab\na|b\nc");
    expect(after("a|b\nc", (t, s) => copyLines(t, s, -1))).toBe("a|b\nab\nc");
    expect(after("[a\nb]", (t, s) => copyLines(t, s, 1))).toBe("a\nb\n[a\nb]");
    expect(after("a|\nb\nc|", (t, s) => copyLines(t, s, 1))).toBe("a\na|\nb\nc\nc|");
  });
});

test("replaces a text by another, with the caret on the same line", () => {
  const edit = replaceText("a = 1\nbcd = 2\ne", "a   = 1\nbcd = 2\ne", [{ anchor: 8, head: 8 }]);
  expect(edit.changes).toEqual([{ start: 2, end: 2, text: "  " }]);
  expect(edit.selections).toEqual([{ anchor: 10, head: 10 }]);
  expect(replaceText("ab", "ab", []).changes).toEqual([{ start: 2, end: 2, text: "" }]);
});
