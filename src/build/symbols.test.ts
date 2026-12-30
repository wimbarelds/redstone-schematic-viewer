import { describe, expect, it } from "vite-plus/test";
import { parseDocument } from "../language/parser";
import { itemOfBlock } from "../minecraft/items";
import { allBlockIds, isBlock } from "../minecraft/resources";
import { itemTitle } from "../minecraft/titles";
import { groupBlocks, searchBlocks } from "./block-groups";
import {
  fitOf,
  legendOf,
  readSymbolUse,
  suggestSymbols,
  wordFor,
  type SymbolScope,
} from "./symbols";

const library = [
  "legend:\n  S = stone\n  H = hopper\n\nbuild:\n  G = glass",
  "# Two\nlegend:\n  H = hopper # below\n  C = chest\n",
  "legend:\n  Ho = hopper\n  C = lit ? stone : chest\n",
];
const text = "legend:\n  h = honey_block\n  B = body\nparams:\n  body = stone\n";
const doc = parseDocument(text, { isBlock });
const scope: SymbolScope = {
  legend: legendOf(text, doc, undefined, new Map([["B", "stone"]])),
  names: new Set(["body"]),
  use: readSymbolUse(library, isBlock),
  isBlock,
  titleOf: itemTitle,
};

describe("symbols for the legend", () => {
  it("reads what the library uses", () => {
    expect([...scope.use.ofBlock.get("hopper")!]).toEqual([
      ["H", 2],
      ["Ho", 1],
    ]);
    expect(scope.use.schematics.get("hopper")).toBe(3);
    expect(scope.use.ofBlock.has("glass")).toBe(false);
  });

  it("knows which block a computed entry is now", () => {
    expect(scope.legend).toEqual([
      { symbol: "h", block: "honey_block" },
      { symbol: "B", block: "stone", formula: "body" },
    ]);
  });

  it("says why a symbol can not be used", () => {
    expect(fitOf("h", "hopper", scope).why[0]).toBe("Already stands for Honey Block");
    for (const taken of ["body", "stone", "2a", ""])
      expect(fitOf(taken, "hopper", scope).taken).toBe(true);
  });

  it("prefers what others use, and warns about a poor fit", () => {
    const [best] = suggestSymbols("hopper", { ...scope, legend: [] });
    expect(best!.symbol).toBe("H");
    expect(wordFor(best!)).toBe("Good");
    // The same letter as another symbol, but for its case.
    expect(fitOf("H", "hopper", scope).why.at(-1)).toContain("Easy to mix up with h");
    expect(wordFor(fitOf("Xyz", "hopper", scope))).toBe("Poor");
  });
});

describe("groups of blocks", () => {
  const groups = groupBlocks(allBlockIds(), itemOfBlock);
  const groupsOf = (id: string) =>
    groups.filter(({ blocks }) => blocks.includes(id)).map((g) => g.name);

  it("puts blocks where the game has them", () => {
    expect(groupsOf("smooth_stone")).toEqual(["Building"]);
    expect(groupsOf("cyan_wool")).toEqual(["Coloured"]);
    expect(groupsOf("grass_block")).toEqual(["Natural"]);
    expect(groupsOf("hopper")).toContain("Redstone");
    expect(groupsOf("water")).toEqual(["Functional"]);
    expect(groupsOf("wall_torch")).toEqual([]);
    for (const { icon, blocks } of groups) expect(blocks).toContain(icon);
  });

  it("finds blocks by any words of their name", () => {
    expect(searchBlocks(groups, "hopper", itemTitle)[0]).toBe("hopper");
    expect(searchBlocks(groups, "block redstone", itemTitle)).toContain("redstone_block");
    expect(searchBlocks(groups, "nothing like it", itemTitle)).toEqual([]);
  });
});
