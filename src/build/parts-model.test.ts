import { describe, expect, it } from "vite-plus/test";
import { composeDocument } from "../language/compose";
import { parseDocument } from "../language/parser";
import { isBlock } from "../minecraft/resources";
import { canEnter, childAt, isIn, readParts, sliceIn, spotOf } from "./parts-model";

const imported = parseDocument(
  [
    "legend:",
    "  S = stone",
    "build:",
    '  insert "stone" { repeat: { x: 2 } }',
    '  insert "stone" { at: [5, 0, 0] }',
  ].join("\n"),
  { isBlock },
);

function open(lines: string[]) {
  const text = lines.join("\n");
  const doc = parseDocument(text, { isBlock });
  const scene = composeDocument(doc, {
    isBlock,
    resolveSchematic: (path) => (path === "components/clock" ? imported : undefined),
  });
  expect(scene.errors).toEqual([]);
  return { text, doc, scene, ...readParts(doc, scene) };
}

const FARM = [
  "# Farm",
  "imports:",
  '  clock = "components/clock"',
  "legend:",
  "  S = stone",
  "  G = glass",
  'slice "lane":',
  "  | S | G |",
  'subcomponent "side":',
  '  insert "lane" { repeat: { z: 2 } }',
  '  insert "stone" { at: [0, 3, 0] } ',
  "build:",
  '  insert "side" { at: [0, 0, 0], repeat: { x: 3 } }',
  '  insert clock as "timer" { at: [0, 9, 0] }',
  "  slice { at: [0, 12, 0] }:",
  '    as "floor"',
  "    | S |",
  "",
  '    as "roof"',
  "    | G |",
];

describe("the parts of a schematic", () => {
  it("knows what each part is, and where it is written", () => {
    const { root, byPath } = open(FARM);
    expect(root.label).toBe("Farm");
    expect(root.children.map(({ label, kind, copies }) => [label, kind, copies])).toEqual([
      ["side", "subcomponent", 3],
      ["timer", "import", 1],
      ["slice 1", "slice", 1],
    ]);
    const [side, timer, slice] = root.children;
    expect(side!.children.map(({ label, kind }) => [label, kind])).toEqual([
      ["lane", "slice"],
      ["stone", "block"],
    ]);
    expect(side!.children[0]!.slice?.name).toBe("lane");
    expect(side!.children[0]!.owner).toBe(side!.defines);
    expect(timer!.from).toBe("components/clock");
    expect(slice!.children.map(({ label, layers }) => [label, layers])).toEqual([
      ["floor", [0]],
      ["roof", [1]],
    ]);
    expect(byPath.get(side!.children[0]!.path)).toBe(side!.children[0]);
  });

  it("does not go into the parts of an import, but knows that a block is in it", () => {
    const { root, scene } = open(FARM);
    const timer = root.children[1]!;
    expect(timer.children).toEqual([]);
    expect(canEnter(timer)).toBe(true);
    expect(canEnter(root.children[0]!.children[1])).toBe(false);
    const blocks = scene.cells.filter((cell) => isIn(cell, spotOf(timer, new Map())));
    expect(blocks).toHaveLength(3);
    expect(childAt(blocks[0]!, "")?.path).toBe(timer.path);
  });

  it("finds the blocks of one copy, inside one copy of what is around it", () => {
    const { root, scene } = open(FARM);
    const lane = root.children[0]!.children[0]!;
    const inLane = (chosen: Array<[string, number]>) =>
      scene.cells
        .filter((cell) => isIn(cell, spotOf(lane, new Map(chosen))))
        .map(({ pos }) => pos.join());
    expect(inLane([])).toEqual(["0,0,0", "1,0,0"]);
    expect(inLane([[lane.path, 1]])).toEqual(["0,0,1", "1,0,1"]);
    expect(inLane([[lane.parent!.path, 2]])).toEqual(["4,0,0", "5,0,0"]);
    // Fewer copies than there were, as after a change to the text.
    expect(inLane([[lane.path, 9]])).toEqual(["0,0,1", "1,0,1"]);
    const block = scene.cells.find(({ pos }) => pos.join() === "4,0,1")!;
    expect(childAt(block, "")).toEqual({ path: lane.parent!.path, copy: 2 });
    expect(childAt(block, lane.parent!.path)).toEqual({ path: lane.path, copy: 1 });
    expect(childAt(block, lane.path)).toBeUndefined();
  });

  it("is itself a slice if there is nothing else in it", () => {
    const { root } = open(["legend:", "  S = stone", 'slice "one":', "  | S |"]);
    expect(sliceIn(root)?.slice?.name).toBe("one");
    const inPlace = open(["legend:", "  S = stone", "build:", "  slice:", "    | S |"]);
    expect(sliceIn(inPlace.root)?.slice).toBeDefined();
    expect(sliceIn(open(FARM).root)).toBeUndefined();
  });

  it("keeps what is repeated or turned, and what is called a slice, apart from what it is all of", () => {
    const { root, scene } = open([
      "legend:",
      "  S = stone",
      'subcomponent "slice":',
      "  slice:",
      "    | S |",
      'subcomponent "row":',
      '  insert "slice" { repeat: { x: 8 } }',
      'subcomponent "column":',
      "  slice { repeat: { y: 3 } }:",
      "    | S |",
      "build:",
      '  insert "row"',
      '  insert "column" { at: [0, 0, 5] }',
    ]);
    const [row, column] = root.children;
    expect(row!.slice).toBeUndefined();
    expect(row!.children.map(({ label, kind, copies }) => [label, kind, copies])).toEqual([
      ["slice", "subcomponent", 8],
    ]);
    expect(row!.children[0]!.slice).toBeDefined();
    const third = spotOf(row!.children[0]!, new Map([[row!.children[0]!.path, 2]]));
    expect(scene.cells.filter((cell) => isIn(cell, third)).map(({ pos }) => pos)).toEqual([
      [2, 0, 0],
    ]);
    expect(column!.children.map(({ kind, copies }) => [kind, copies])).toEqual([["slice", 3]]);
  });

  it("keeps the items that place nothing", () => {
    const { root } = open([
      "legend:",
      "  S = stone",
      "build:",
      '  insert "stone" { repeat: { x: 0 } }',
      '  insert "stone"',
    ]);
    expect(root.children.map(({ copies }) => copies)).toEqual([0, 1]);
    expect(canEnter(root.children[0])).toBe(false);
  });
});
