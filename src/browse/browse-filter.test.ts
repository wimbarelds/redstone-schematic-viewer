import { describe, expect, it } from "vite-plus/test";
import { facetCounts, makeItem, search, type Facts, type Filters } from "./browse-filter";
import type { Entry } from "../library/catalog";
import { readAttribute, readTags } from "../language/tags";

const item = (path: string, tags: string, rest: Partial<Entry & Facts> = {}) =>
  makeItem(
    {
      key: path,
      path,
      familyId: path.split("#")[0],
      name: path,
      tier: "component",
      attributes: {},
      text: "",
      origin: "shipped",
      tags: readTags(tags),
      ...rest,
    },
    { size: [3, 3, 3], count: 9, blockIds: [], adjustable: false, ...rest },
  );
const filters = (chosen: Record<string, string[]>): Filters =>
  new Map(Object.entries(chosen).map(([group, values]) => [group, new Set(values)]));

const items = [
  item("hopper-clock", "timing, clock", {
    attributes: { author: ["Etho"], layout: ["horizontal"] },
    blockIds: ["hopper", "comparator"],
  }),
  item("torch-clock", "Timing, Clock", {
    attributes: { layout: ["vertical"] },
    blockIds: ["redstone_torch"],
    size: [4, 1, 1],
  }),
  item("loader#a", "minecart, loader", { tier: "build", blockIds: ["hopper"] }),
  item("loader#b", "minecart, loader", {
    tier: "build",
    attributes: { author: ["ilmango"], layout: ["3d"] },
  }),
];
const found = (query: string, chosen: Record<string, string[]> = {}) =>
  search(items, query, filters(chosen)).map(({ item: { entry } }) => entry.path);

describe("labels", () => {
  it("ignores capitals and spacing, and reads attributes", () => {
    expect(readTags("Item  transport,  item transport,,")).toEqual(["item transport"]);
    expect(readAttribute("author", "Etho, ilmango")).toEqual(["Etho", "ilmango"]);
    expect(readAttribute("category", " Clocks ")).toEqual(["clocks"]);
  });
});

describe("browsing", () => {
  it("shows one result for each family", () => {
    expect(found("")).toEqual(["hopper-clock", "torch-clock", "loader#a"]);
  });

  it("opens the variant that matches", () => {
    expect(found("ilmango")).toEqual(["loader#b"]);
    expect(found("", { layout: ["3d"] })).toEqual(["loader#b"]);
  });

  it("needs every tag, but any of the types or layouts", () => {
    expect(found("", { tag: ["timing", "clock"] })).toEqual(["hopper-clock", "torch-clock"]);
    expect(found("", { tag: ["clock", "loader"] })).toEqual([]);
    expect(found("", { layout: ["vertical", "horizontal"] })).toHaveLength(2);
    expect(found("", { type: ["component", "build"] })).toHaveLength(3);
    expect(found("", { author: ["Etho"] })).toEqual(["hopper-clock"]);
  });

  it("ranks names above the blocks used", () => {
    const ranks = search(items, "hopper", new Map()).map((r) => [r.item.entry.path, r.rank]);
    expect(ranks).toEqual([
      ["hopper-clock", 0],
      ["loader#a", 2],
    ]);
  });

  it("finds features from the blocks", () => {
    expect(found("", { feature: ["narrow"] })).toEqual(["torch-clock"]);
  });

  it("counts families, and keeps other types on offer", () => {
    const chosen = filters({ type: ["build"] });
    expect(facetCounts(items, "", chosen, "tag")).toEqual([
      ["loader", 1],
      ["minecart", 1],
    ]);
    expect(facetCounts(items, "", chosen, "type")).toEqual([
      ["component", 2],
      ["build", 1],
    ]);
    expect(facetCounts(items, "", filters({ tag: ["gone"] }), "tag")).toContainEqual(["gone", 0]);
  });
});
