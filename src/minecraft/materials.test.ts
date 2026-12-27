import { describe, expect, it } from "vite-plus/test";
import { holds, listMaterials, materialName } from "./materials";
import type { Cell } from "../language/cell";

const cell = (id: string, rest: Partial<Cell> = {}): Cell => ({
  id,
  dir: "",
  setting: "",
  notes: [],
  token: "",
  ...rest,
});
const counts = (cells: Cell[]) =>
  Object.fromEntries(listMaterials(cells, new Map()).map(({ id, count }) => [id, count]));

describe("materials", () => {
  it("names blocks after their item", () => {
    expect(materialName("smooth_stone")).toBe("Smooth stone");
    expect(materialName("redstone_wire")).toBe("Redstone dust");
  });

  it("keeps the legend's order, joins symbols for one block and lists unused ones", () => {
    const legend = new Map([
      ["S", "stone"],
      ["H", "hopper"],
      ["St", "stone"],
      ["slime_block", "slime_block"],
    ]);
    const listed = listMaterials([cell("glass"), cell("stone"), cell("stone")], legend);
    expect(listed.map(({ id, symbols, count }) => [id, symbols, count])).toEqual([
      ["stone", ["S", "St"], 2],
      ["hopper", ["H"], 0],
      ["slime_block", [], 0],
      ["glass", [], 1],
    ]);
  });

  it("counts items rather than blocks", () => {
    expect(
      counts([
        cell("sticky_piston"),
        cell("piston_head"),
        cell("oak_slab", { dir: "u", setting: "d" }),
        cell("oak_slab", { dir: "u" }),
        cell("oak_door", { rawProps: { half: "lower" } }),
        cell("oak_door", { rawProps: { half: "upper" } }),
        cell("candle", { rawProps: { candles: "3" } }),
      ]),
    ).toEqual({ sticky_piston: 1, piston_head: 0, oak_slab: 3, oak_door: 1, candle: 3 });
  });

  it("leaves out air and bedrock, but not what shares their cell", () => {
    const legend = new Map([
      ["B", "bedrock"],
      ["_", "air"],
    ]);
    const frame = { id: "item_frame", dir: "u", item: "" };
    const listed = listMaterials([cell("bedrock", { frame }), cell("stone")], legend);
    expect(listed.map(({ id, count }) => [id, count])).toEqual([
      ["item_frame", 1],
      ["stone", 1],
    ]);
  });

  it("counts a sheep that shares a cell", () => {
    const shared = cell("torch", { mob: { id: "lime_sheep", dir: "e" } });
    expect(counts([shared])).toEqual({ torch: 1, lime_sheep: 1 });
    expect(holds(shared, "lime_sheep")).toBe(true);
  });

  it("counts carts and frames that share a cell", () => {
    const shared = cell("rail", {
      cart: { id: "hopper_minecart", dir: "e" },
      frame: { id: "item_frame", dir: "s", item: "diamond" },
    });
    expect(counts([shared])).toEqual({ rail: 1, hopper_minecart: 1, item_frame: 1 });
    expect(holds(shared, "hopper_minecart")).toBe(true);
    expect(holds(shared, "minecart")).toBe(false);
  });
});
