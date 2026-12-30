import { describe, expect, it } from "vite-plus/test";
import type { SliceNode } from "../language/ast";
import { deleteItems } from "../language/ast-edit";
import { composeDocument } from "../language/compose";
import { parseDocument } from "../language/parser";
import {
  addItem,
  addLayer,
  addSymbol,
  conditionOf,
  duplicateItem,
  EMPTY,
  gridOf,
  keepPlace,
  moveItem,
  readCell,
  removeLayer,
  renameItem,
  addNote,
  insertLine,
  removeLines,
  setCells,
  shiftBetween,
  writeCell,
} from "./edits";
import { readParts } from "./parts-model";

const text = (...lines: string[]) => lines.join("\n") + "\n";
const cell = (token: string) => () => ({ token, notes: [] });
const firstSlice = (source: string): SliceNode => parseDocument(source).slices[0]!;

const SLICE = text(
  "legend:",
  "  S  = stone",
  "  Rp = repeater",
  "",
  'slice "a": # keep',
  "  | S | Rp:e2 | # keep this",
  "  | S | .     |",
  "",
  '  as "top"',
  "  | . | S |",
  "  | S | S |",
);

describe("changing the cells of a slice", () => {
  it("only writes the layer that changes, and keeps comments", () => {
    const { text: next, growth } = setCells(SLICE, firstSlice(SLICE), 0, [[1, 1]], cell("S"));
    expect(growth).toEqual({ top: 0, bottom: 0, left: 0, right: 0 });
    expect(next).toBe(SLICE.replace("| .     |", "| S     |"));
  });

  it("reads and writes notes behind a block", () => {
    expect(readCell("Rp:e2 1 12")).toEqual({ token: "Rp:e2", notes: [1, 12] });
    expect(readCell("S[a=b c] 3")).toEqual({ token: "S[a=b c]", notes: [3] });
    expect(readCell("  ")).toEqual(EMPTY);
    expect(writeCell(readCell("S 1 2"))).toBe("S 1 2");
  });

  it("grows only when something is placed outside of it", () => {
    const slice = firstSlice(SLICE);
    const empty = setCells(SLICE, slice, 0, [[-1, 0]], () => EMPTY);
    expect(empty.text).toBe(SLICE);
    const above = setCells(SLICE, slice, 0, [[-1, 2]], cell("S"));
    expect(above.growth).toEqual({ top: 1, bottom: 0, left: 0, right: 1 });
    const grids = gridOf(firstSlice(above.text)).map((grid) =>
      grid.map((row) => row.map(writeCell).join(" ")),
    );
    expect(grids).toEqual([
      [". . S", "S Rp:e2 .", "S . ."],
      [". . .", ". S .", "S S ."],
    ]);
    expect(above.text).toContain("# keep this");
    expect(parseDocument(above.text).errors).toEqual([]);
  });

  it("gets smaller again when the last block of a side is taken away", () => {
    const { text: larger } = setCells(SLICE, firstSlice(SLICE), 0, [[-2, 3]], cell("S"));
    const back = setCells(larger, firstSlice(larger), 0, [[0, 3]], () => EMPTY);
    expect(back).toEqual({ text: SLICE, growth: { top: -2, bottom: 0, left: 0, right: -2 } });
    // In another layer there is still something at the right.
    const kept = setCells(SLICE, firstSlice(SLICE), 0, [[0, 1]], () => EMPTY);
    expect(kept.growth.right).toBe(0);
  });

  it("keeps room that was there already, and the size of a slice without blocks", () => {
    const roomy = text("legend:", "  S = stone", "", 'slice "a":', "  | S | S | . |");
    const less = setCells(roomy, firstSlice(roomy), 0, [[0, 0]], () => EMPTY);
    expect(gridOf(firstSlice(less.text))[0]![0]!.map(writeCell)).toEqual(["S", "."]);
    const both: Array<[number, number]> = [
      [0, 0],
      [0, 1],
    ];
    const none = setCells(roomy, firstSlice(roomy), 0, both, () => EMPTY);
    expect(gridOf(firstSlice(none.text))[0]![0]).toHaveLength(3);
  });

  it("adds and removes rows, columns and layers", () => {
    const wider = insertLine(SLICE, firstSlice(SLICE), "column", 1);
    expect(gridOf(firstSlice(wider))[1]![1]!.map(writeCell)).toEqual(["S", ".", "S"]);
    expect(removeLines(wider, firstSlice(wider), "column", [1])).toBe(SLICE);
    const lower = removeLines(SLICE, firstSlice(SLICE), "row", [0]);
    expect(gridOf(firstSlice(lower)).map((grid) => grid.length)).toEqual([1, 1]);
    expect(removeLines(lower, firstSlice(lower), "row", [0])).toBe(lower);
    const more = addLayer(SLICE, firstSlice(SLICE), 0);
    expect(firstSlice(more).layers).toHaveLength(3);
    expect(firstSlice(more).layerLabels?.[0]?.from).toBe(2);
    expect(removeLayer(more, firstSlice(more), 1)).toBe(SLICE);
  });

  it("adds a note after the others, or in a list of its own", () => {
    const add = (source: string, note: string) => addNote(source, parseDocument(source), note);
    const one = add(SLICE, "Input");
    expect(one).toEqual({ text: `${SLICE.trimEnd()}\n\nnotes:\n  1 = Input\n`, number: 1 });
    const two = add(one.text, "Output # 2");
    expect(two).toEqual({ text: `${one.text}  2 = Output # 2\n`, number: 2 });
    expect(parseDocument(two.text).notes.map(({ text: said }) => said)).toEqual([
      "Input",
      "Output # 2",
    ]);
  });

  it("follows the cells when a slice gets another size", () => {
    const [before] = gridOf(firstSlice(SLICE));
    const { text: after } = setCells(SLICE, firstSlice(SLICE), 0, [[-3, -2]], cell("S"));
    const [larger] = gridOf(firstSlice(after));
    expect(larger).toHaveLength(before!.length + 3);
    expect(shiftBetween(before!, larger!)).toEqual([3, 2]);
    expect(shiftBetween(larger!, before!)).toEqual([-3, -2]);
  });

  it("removes a layer with its label", () => {
    const one = removeLayer(SLICE, firstSlice(SLICE), 1);
    expect(one).not.toContain("top");
    expect(parseDocument(one).errors).toEqual([]);
    expect(firstSlice(one).layers).toHaveLength(1);
    expect(removeLayer(one, firstSlice(one), 0)).toBe(one);
    const first = removeLayer(SLICE, firstSlice(SLICE), 0);
    expect(first).toContain('as "top"');
    expect(firstSlice(first).layers).toHaveLength(1);
  });
});

describe("keeping blocks where they are when a slice grows", () => {
  const LEGEND = ["legend:", "  S = stone", "  G = glass"];
  /** Where the glass is, which was there before the slice grew. */
  const glass = (source: string) =>
    composeDocument(parseDocument(source), {})
      .cells.filter(({ cell: { id } }) => id === "glass")
      .map(({ pos }) => pos.join())
      .sort();
  const relative = (source: string) => {
    const { origin } = composeDocument(parseDocument(source), {});
    return glass(source).map((at) =>
      at
        .split(",")
        .map((n, i) => Number(n) + origin[i]!)
        .join(),
    );
  };

  for (const plane of ["xy", "xz", "zy"])
    for (const turn of [
      "",
      ", rotate: 90cw",
      ", rotate: 180",
      ", rotate: 90ccw, flip: x",
      ", flip: z",
    ])
      it(`moves an insert in plane ${plane}${turn}`, () => {
        const source = text(
          ...LEGEND,
          `slice "a" { plane: ${plane} }:`,
          "  | G | S |",
          "  | S | S |",
          "  | S | S |",
          "build:",
          `  insert "a" { at: [4, 4, 4]${turn} }`,
          '  insert "stone" { at: [0, 0, 0] }',
        );
        const all: Array<[number, number]> = [
          [-1, 0],
          [3, 0],
          [0, -1],
          [0, 2],
        ];
        for (const place of all) {
          const { text: grown, growth } = setCells(
            source,
            firstSlice(source),
            0,
            [place],
            cell("S"),
          );
          const doc = parseDocument(grown);
          const kept = keepPlace(grown, doc, doc.slices[0]!, growth);
          expect(relative(kept)).toEqual(relative(source));
        }
      });

  it("is the same as before once what was added is gone", () => {
    for (const at of ["", " { at: [w + 1, 2, 0] }", " { at: [w, 2, 0], rotate: 90cw }"]) {
      const insert = [`  insert "a"${at}`, '  insert "S"'];
      const source = text(
        ...LEGEND,
        "params:",
        "  w = 3",
        'slice "a":',
        "  | G |",
        "build:",
        ...insert,
      );
      const change = (from: string, place: [number, number], token: string) => {
        const { text: next, growth } = setCells(from, firstSlice(from), 0, [place], cell(token));
        const doc = parseDocument(next);
        return keepPlace(next, doc, doc.slices[0]!, growth);
      };
      const larger = change(source, [1, -1], "S");
      expect(larger).not.toBe(source);
      expect(change(larger, [1, 0], ".")).toBe(source);
    }
  });

  it("writes a formula on, and leaves a stack alone", () => {
    const grow = (...build: string[]) => {
      const source = text(...LEGEND, "params:", "  w = 3", 'slice "a":', "  | G |", ...build);
      const { text: grown, growth } = setCells(source, firstSlice(source), 0, [[0, -1]], cell("S"));
      const doc = parseDocument(grown);
      return keepPlace(grown, doc, doc.slices[0]!, growth);
    };
    expect(grow("build:", '  insert "a" { at: [w + 1, 0, 0] }', '  insert "S"')).toContain(
      "at: [w, 0, 0]",
    );
    expect(grow("build:", '  insert "a"', '  insert "S"')).toContain(
      'insert "a" { at: [-1, 0, 0] }',
    );
    expect(grow("build { stack: y }:", '  insert "a"', '  insert "S"')).toContain('insert "a"\n');
  });
});

describe("changing the items of a schematic", () => {
  const ITEMS = text(
    "legend:",
    "  S = stone",
    'subcomponent "side":',
    '  insert "S" { at: [0, 0, 0] } # one',
    "  slice { at: [0, 2, 0] }:",
    "    | S |",
    "build:",
    '  insert "side"',
  );

  it("names items, and takes the name away", () => {
    const [stone, slice] = parseDocument(ITEMS).subcomponents[0]!.items;
    const named = renameItem(ITEMS, stone!, 'a "floor"');
    expect(named).toContain('insert "S" as "a floor" { at: [0, 0, 0] } # one');
    expect(renameItem(named, parseDocument(named).subcomponents[0]!.items[0]!, "S")).toBe(ITEMS);
    const roof = renameItem(ITEMS, slice!, "roof");
    expect(roof).toContain('slice as "roof" { at: [0, 2, 0] }:');
    expect(parseDocument(roof).errors).toEqual([]);
    expect(renameItem(roof, parseDocument(roof).subcomponents[0]!.items[1]!, "")).toBe(ITEMS);
  });

  it("moves an item within a subcomponent", () => {
    const side = parseDocument(ITEMS).subcomponents[0]!;
    const { text: moved, index } = moveItem(ITEMS, side, 1, -1)!;
    expect(index).toBe(0);
    const sub = parseDocument(moved).subcomponents[0]!;
    expect(sub.items.map(({ kind }) => kind)).toEqual(["slice", "insert"]);
    expect(moveItem(moved, sub, 0, 1)?.text).toBe(ITEMS);
    expect(moveItem(ITEMS, side, 0, -1)).toBeUndefined();
  });

  describe("in an if", () => {
    const IF = text(
      "params:",
      "  roof = true",
      "  tall = false",
      "legend:",
      "  S = stone",
      "build:",
      '  insert "S" as "a"',
      "  if (roof): # keep",
      '    insert "S" as "b" { at: [1, 0, 0] }',
      "    if (tall && roof):",
      '      insert "S" as "c" { at: [2, 0, 0] }',
      "  else:",
      '    insert "S" as "d" { at: [3, 0, 0] }',
      '  insert "S" as "e" { at: [4, 0, 0] }',
    );
    const names = (source: string) => {
      const { errors, warnings, build } = parseDocument(source);
      expect(errors).toEqual([]);
      return [build!.items.map(({ label }) => label!.text).join(""), warnings.length];
    };
    const build = parseDocument(IF).build!;
    const item = (name: string) => build.items.findIndex(({ label }) => label!.text === name);

    it("moves an item past all of it, and no further than its branch", () => {
      const past = moveItem(IF, build, item("a"), 1)!;
      expect(names(past.text)).toEqual(["bcdae", 0]);
      expect(past.index).toBe(3);
      expect(moveItem(past.text, parseDocument(past.text).build!, 3, -1)!.text).toBe(IF);
      expect(names(moveItem(IF, build, item("e"), -1)!.text)).toEqual(["aebcd", 0]);
      const inside = moveItem(IF, build, item("b"), 1)!;
      expect(names(inside.text)).toEqual(["acbde", 0]);
      expect(parseDocument(inside.text).build!.items[2]!.when?.kind).toBe("if");
      expect(moveItem(IF, build, item("b"), -1)).toBeUndefined();
      expect(moveItem(IF, build, item("c"), -1)).toBeUndefined();
      expect(moveItem(IF, build, item("d"), 1)).toBeUndefined();
    });

    const without = (source: string, ...labels: string[]) => {
      const doc = parseDocument(source);
      const items = doc.build!.items.filter(({ label }) => labels.includes(label!.text));
      return deleteItems(source, doc, items);
    };

    it("takes out branches with nothing left in them", () => {
      expect(without(IF, "c")).not.toContain("tall &&");
      expect(names(without(IF, "c"))).toEqual(["abde", 0]);
      expect(names(without(IF, "d"))).toEqual(["abce", 0]);
      expect(without(IF, "d")).not.toContain("else");
      // The else still counts on its condition.
      const first = without(IF, "b", "c");
      expect(first).toContain("  if (roof): # keep\n  else:\n");
      expect(names(first)).toEqual(["ade", 1]);
      expect(names(without(first, "d"))).toEqual(["ae", 0]);
      expect(without(first, "d")).not.toContain("if");
      expect(without(IF, "b", "c", "d")).toBe(without(first, "d"));
    });

    it("adds after it, and copies in it", () => {
      const last = without(IF, "e");
      const added = addItem(last, parseDocument(last), undefined, ['insert "S" as "f"']);
      expect(added.endsWith('\n  insert "S" as "f"\n')).toBe(true);
      expect(names(added)).toEqual(["abcdf", 0]);
      const copied = duplicateItem(IF, build.items[item("c")]!, 1);
      expect(parseDocument(copied).build!.items[3]!.when?.within?.kind).toBe("if");
    });

    it("says when an item is placed", () => {
      const when = (name: string) => conditionOf(IF, build.items[item(name)]!.when!);
      expect(when("b")).toBe("roof");
      expect(when("c")).toBe("roof and tall && roof");
      expect(when("d")).toBe("not roof");
    });
  });

  it("puts a copy beside an item, also where its place is a formula", () => {
    const place = (at: string, end = "\n") => {
      const source = `build:\n  insert "S" { at: ${at} }${end}`;
      return duplicateItem(source, parseDocument(source).build!.items[0]!, 3).split("\n");
    };
    expect(place("[1, 0, 2]")).toEqual([
      "build:",
      '  insert "S" { at: [1, 0, 2] }',
      '  insert "S" { at: [4, 0, 2] }',
      "",
    ]);
    expect(place("[1, 0, 2]", "").slice(1, 3)).toEqual([
      '  insert "S" { at: [1, 0, 2] }',
      '  insert "S" { at: [4, 0, 2] }',
    ]);
    expect(place("[n, 0, 2]")[2]).toBe('  insert "S" { at: [n + 3, 0, 2] }');
    expect(place("[a ? 1 : 2, 0, 2]")[2]).toBe('  insert "S" { at: [(a ? 1 : 2) + 3, 0, 2] }');
  });

  it("adds an item where you are", () => {
    const doc = parseDocument(ITEMS);
    const { root } = readParts(doc, composeDocument(doc, {}));
    const inside = addItem(ITEMS, doc, root.children[0], ['insert "S" { at: [9, 0, 0] }']);
    expect(parseDocument(inside).subcomponents[0]!.items).toHaveLength(3);
    const lines = ["slice { at: [0, 5, 0] }:", "  | . |"];
    const atRoot = parseDocument(addItem(ITEMS, doc, root, lines));
    expect(atRoot.errors).toEqual([]);
    expect(atRoot.build!.items.map(({ kind }) => kind)).toEqual(["insert", "slice"]);
  });

  it("adds a symbol to the legend, or starts one", () => {
    const next = addSymbol(SLICE, parseDocument(SLICE), "G", "glass");
    expect(next).toContain("  Rp = repeater\n  G  = glass\n");
    const none = text("# Title", "", 'slice "a":', "  | stone |");
    const started = addSymbol(none, parseDocument(none), "G", "glass");
    expect(started).toBe(
      text("# Title", "", "legend:", "  G = glass", "", 'slice "a":', "  | stone |"),
    );
  });
});
