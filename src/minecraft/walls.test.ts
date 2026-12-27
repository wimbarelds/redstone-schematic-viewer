import { describe, expect, it } from "vite-plus/test";
import { resolveBlocks } from "./blocks";
import { isBlock } from "./resources";
import { composeDocument } from "../language/compose";
import { parseDocument } from "../language/parser";

/** The state of the block in the middle of the bottom row. */
const middle = (...rows: string[]) => block(0, `  slice { plane: xy }:\n${table(rows)}`);
const table = (rows: string[]) => rows.map((row) => `    | ${row} |\n`).join("");

/** The state of the block at x = 1, y = 0 and this z. */
function block(z: number, build: string) {
  const text = `# Test\n\nlegend:\n  W = stone_brick_wall\n  F = oak_fence\n  G = white_stained_glass\n  S = stone\n  T = oak_trapdoor\n\nbuild:\n${build}`;
  const scene = composeDocument(parseDocument(text, { isBlock }), { isBlock, isItem: () => true });
  expect(scene.errors).toEqual([]);
  return resolveBlocks(scene.cells, scene.size).blocks.find(
    ({ pos }) => pos[0] === 1 && pos[1] === 0 && pos[2] === z,
  )!.properties;
}

describe("walls and fences", () => {
  it("join to glass, as in the game", () => {
    expect(middle("G | W | S")).toMatchObject({ west: "low", east: "low", up: "false" });
    expect(middle("G | F | .")).toMatchObject({ west: "true", east: "false" });
  });

  it("have tall sides below glass", () => {
    expect(middle(". | G | .", "G | W | S")).toMatchObject({ west: "tall", east: "tall" });
  });

  it("have no post where four sides meet", () => {
    const layer = (...rows: string[]) => block(1, `  slice { plane: xz }:\n${table(rows)}`);
    expect(layer(". | G | .", "G | W | S", ". | S | .")).toMatchObject({ up: "false" });
    expect(layer(". | G | .", "G | W | .", ". | S | .")).toMatchObject({ up: "true" });
  });

  it("join to an open trapdoor that stands against them", () => {
    expect(middle(". | W | T:e*")).toMatchObject({ east: "low" });
    expect(middle(". | W | T:w*")).toMatchObject({ east: "none" });
    expect(middle(". | W | T:e")).toMatchObject({ east: "none" });
  });

  it("continue the post of the wall on top", () => {
    expect(middle("S | W | .", "S | W | S")).toMatchObject({ up: "true" });
    expect(middle("S | W | S", "S | W | S")).toMatchObject({ up: "false" });
  });
});
