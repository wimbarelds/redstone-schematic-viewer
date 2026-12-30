import { expect, test } from "vite-plus/test";
import { composeDocument } from "../language/compose";
import { parseDocument } from "../language/parser";
import type { PlacedBlock } from "../minecraft/blocks";
import { readParts } from "./parts-model";
import { slicesIn, writeCells } from "./slice-editor";
import { readSlice } from "./slice-scene";

const TEXT = `legend:
  S = stone
  G = glass

slice "wall":
  | S | G |
  | S | . |

build:
  insert "wall" { at: [2, 0, 0], rotate: 90cw }
  slice { at: [9, 0, 0] }:
    | G |
`;
const options = { isBlock: () => true, isItem: () => true };
const parse = (text: string) => parseDocument(text, options);

test("finds the slices in the order of the text", () => {
  expect(slicesIn(parse(TEXT)).map(({ name }) => name)).toEqual(["wall", undefined]);
});

test("grows a slice for a new symbol, and leaves the other blocks where they were", () => {
  const before = parse(TEXT);
  const { text, growth } = writeCells(
    TEXT,
    before,
    slicesIn(before)[0],
    0,
    [[0, -1]],
    () => ({ token: "O", notes: [] }),
    parse,
    { symbol: "O", block: "observer" },
  );
  expect(growth).toEqual({ top: 0, bottom: 0, left: 1, right: 0 });
  expect(text).toContain("  O = observer\n");
  expect(text).toContain("  | O | S | G |\n  | . | S | . |\n");
  const placed = (source: string) => {
    const { cells, origin } = composeDocument(parse(source), options);
    return cells
      .filter(({ cell }) => cell.id !== "observer")
      .map(({ cell, pos }) => [cell.id, ...pos.map((n, i) => n + origin[i])].join())
      .sort();
  };
  expect(placed(text)).toEqual(placed(TEXT));
});

test("reads a turned slice the way it is written", () => {
  const doc = parse(TEXT);
  const scene = composeDocument(doc, options);
  const node = readParts(doc, scene).root.children[0];
  const [cells] = readSlice(doc, node, node.slice!, options, scene.cells as never as PlacedBlock[]);
  expect(cells.map(({ row, col, block }) => [row, col, block.id])).toEqual(
    expect.arrayContaining([
      [0, 0, "stone"],
      [0, 1, "glass"],
      [1, 0, "stone"],
    ]),
  );
  expect(cells).toHaveLength(3);
});
