import { resolveBlocks } from "../blocks";
import { describe, expect, it } from "vite-plus/test";
import { groupBuildItemsIntoSubcomponent } from "./ast-edit";
import { composeDocument, type ComposedScene } from "./compose";
import { parseDocument } from "./parser";

const run = (src: string) => composeDocument(parseDocument(src));
const blocks = (scene: ComposedScene) =>
  scene.cells
    .map((c) => `${c.cell.id}@${c.pos.map((v, i) => v + scene.origin[i]).join(",")}`)
    .sort();
const group = (src: string, indices: number[]) =>
  groupBuildItemsIntoSubcomponent(src, parseDocument(src), indices)!.text;

describe("composer regressions", () => {
  it("keeps one instance per build item, even for one that places nothing", () => {
    const scene = run(`build:
  insert "stone" { at: [0, 0, 0], repeat: { x: 0 } }
  insert "glass" { at: [2, 0, 0] }
`);
    expect(scene.instances.map((i) => [i.target, i.copyCount])).toEqual([
      ["stone", 0],
      ["glass", 1],
    ]);
  });

  it("leaves blocks where they are when grouping, also with a repeat going backwards", () => {
    const src = `build:
  insert "stone" { at: [0, 0, 3], repeat: { -z: 4 } }
  insert "glass" { at: [2, 0, 3] }
  insert "dirt" { at: [5, 0, 0] }
`;
    const out = group(src, [0, 1]);
    expect(run(out).errors).toEqual([]);
    expect(blocks(run(out))).toEqual(blocks(run(src)));
  });

  it("refuses to group formula positions and stacked builds", () => {
    const formula = `params:
  h = 5
build:
  insert "stone" { at: [3, h, 0] }
  insert "glass" { at: [4, h, 0] }
`;
    expect(() => group(formula, [0, 1])).toThrow("formula");
    const stacked = `build { stack: x }:
  insert "stone"
  insert "glass"
  insert "dirt"
`;
    expect(() => group(stacked, [1, 2])).toThrow("stacked");
  });

  it("reports too many blocks from nested repeats instead of crashing", () => {
    const scene = run(`subcomponent "a":
  insert "stone" { repeat: { x: 64, z: 64 } }
build:
  insert "a" { repeat: { y: 64 } }
`);
    expect(scene.errors[0]?.message).toContain("over the limit");
  });

  it("turns raw block states with the block", () => {
    const scene = run(`legend:
  L = oak_log
  F = oak_fence
slice "a" { plane: xy }:
  | L[axis=x] | F[north=true] |
build:
  insert "a" { rotate: 90cw }
`);
    expect(scene.cells.map((c) => c.cell.rawProps)).toEqual([{ axis: "z" }, { east: "true" }]);
  });

  it("turns raw crafter orientations and rail shapes", () => {
    const scene = run(`legend:
  C = crafter
  R = rail
slice "a" { plane: xy }:
  | C:n[orientation=east_up] | C:n[orientation=up_north] | R:n[shape=north_east] | R:n[shape=ascending_west] | R:n[shape=north_south] |
build:
  insert "a" { rotate: 90cw }
`);
    expect(scene.errors).toEqual([]);
    expect(scene.cells.map((c) => c.cell.rawProps)).toEqual([
      { orientation: "south_up" },
      { orientation: "up_east" },
      { shape: "south_east" },
      { shape: "ascending_north" },
      { shape: "east_west" },
    ]);
  });

  it("keeps the note numbers that the document gives", () => {
    const scene = run(`legend:
  S = stone
slice "a" { plane: xy }:
  | S 5 | S 2 |
build:
  insert "a"
notes:
  2 = two
  5 = five
`);
    expect([...scene.notes.keys()].sort((a, b) => a - b)).toEqual([2, 5]);
  });
});

describe("state shorthand", () => {
  it("reads a powered comparator and a lit copper bulb", () => {
    const scene = composeDocument(
      parseDocument(`legend:
  C  = comparator
  Cb = waxed_copper_bulb
  N  = note_block
slice { plane: xy }:
  | C:w* | C:w-* | C:w- | Cb:* | Cb | N:* |
`),
    );
    expect(scene.errors).toEqual([]);
    const states = resolveBlocks(scene.cells, scene.size).blocks.map((b) => b.properties);
    expect(states.map((p) => [p.mode, p.powered, p.lit])).toEqual([
      ["compare", "true", undefined],
      ["subtract", "true", undefined],
      ["subtract", "false", undefined],
      [undefined, undefined, "true"],
      [undefined, undefined, undefined],
      [undefined, "true", undefined],
    ]);
  });
});
