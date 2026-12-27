import { describe, expect, it } from "vite-plus/test";
import { describeBlock } from "./block-hud";
import type { PlacedBlock } from "../minecraft/blocks";

const repeater: PlacedBlock = {
  pos: [0, 1, 2],
  id: "repeater",
  properties: { delay: "4", facing: "north", locked: "false" },
  cell: { id: "repeater", dir: "n", setting: "4", notes: [], token: "r:n4" },
  primarySlice: true,
};

describe("block details", () => {
  it("lists the name, place, symbol and state of a block", () => {
    expect(describeBlock(repeater)).toEqual([
      { value: "Redstone repeater" },
      { value: "minecraft:repeater" },
      { label: "XYZ", value: "0 / 1 / 2" },
      { label: "Symbol", value: "r:n4" },
      { label: "delay", value: "4", kind: "number" },
      { label: "facing", value: "north", kind: "direction" },
      { label: "locked", value: "false", kind: "false" },
    ]);
  });

  it("names the component, and leaves out a symbol that is just the name", () => {
    const block = { ...repeater, properties: {}, cell: { ...repeater.cell, token: "repeater" } };
    expect(describeBlock(block, "clock").slice(3)).toEqual([
      { label: "Component", value: "clock" },
    ]);
  });
});
