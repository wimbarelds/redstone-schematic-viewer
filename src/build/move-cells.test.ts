import { describe, expect, it } from "vite-plus/test";
import { EMPTY } from "./edits";
import { inTheWay, moveCells, type MoveOptions, type Place } from "./move-cells";

/** A grid with a letter for each block. */
const rows = (...lines: string[]) => lines.map((line) => line.split(""));
const cellIn = (grid: string[][]) => (row: number, col: number) => {
  const token = grid[row]?.[col] ?? ".";
  return token === "." ? EMPTY : { token, notes: [] };
};
const area = ([a, b]: Place, [c, d]: Place) => {
  const all: Place[] = [];
  for (let row = a; row <= c; row++) for (let col = b; col <= d; col++) all.push([row, col]);
  return all;
};
function moved(grid: string[][], places: Place[], by: Place, options: Partial<MoveOptions> = {}) {
  const after = moveCells(cellIn(grid), places, by, {
    how: "replace",
    withEmpty: false,
    ...options,
  });
  return grid.map((line, row) =>
    line.map((token, col) => after.get(`${row},${col}`)?.token ?? token).join(""),
  );
}

describe("moveCells", () => {
  it("moves blocks over cells that they leave themselves", () => {
    const grid = rows("AB", "CD", "..");
    expect(inTheWay(cellIn(grid), area([0, 0], [1, 1]), [1, 0])).toEqual([]);
    expect(moved(grid, area([0, 0], [1, 1]), [1, 0])).toEqual(["..", "AB", "CD"]);
  });

  it("replaces what is there, but not with empty cells unless asked to", () => {
    const grid = rows("A.", "XY");
    expect(inTheWay(cellIn(grid), area([0, 0], [0, 1]), [1, 0])).toEqual([[1, 0]]);
    expect(moved(grid, area([0, 0], [0, 1]), [1, 0])).toEqual(["..", "AY"]);
    expect(moved(grid, area([0, 0], [0, 1]), [1, 0], { withEmpty: true })).toEqual(["..", "A."]);
  });

  it("swaps with what is there, also past the rest of the selection", () => {
    const grid = rows("A", "B", "X");
    expect(moved(grid, area([0, 0], [1, 0]), [1, 0], { how: "swap" })).toEqual(["X", "A", "B"]);
    expect(moved(rows("A.X"), [[0, 0]], [0, 2], { how: "swap" })).toEqual(["X.A"]);
  });

  it("leaves out blocks that land on others, if those are kept", () => {
    const grid = rows("AB", "CD", "X.");
    expect(moved(grid, area([0, 0], [1, 1]), [1, 0], { how: "keep" })).toEqual(["..", "AB", "XD"]);
  });

  it("goes outside of the slice", () => {
    const after = moveCells(cellIn(rows("A")), [[0, 0]], [-2, 1], {
      how: "replace",
      withEmpty: false,
    });
    expect([...after].map(([key, { token }]) => [key, token])).toEqual([
      ["0,0", "."],
      ["-2,1", "A"],
    ]);
  });
});
