import { describe, expect, it } from "vite-plus/test";
import { entries, families, resolveLibraryDocument } from "../library/catalog";
import { isItem } from "../minecraft/items";
import { isBlock } from "../minecraft/resources";
import { composeDocument } from "./compose";
import { parseDocument } from "./parser";

describe("migrated v2 schematic library", () => {
  it("loads all schematics organized into tiers and variant families", () => {
    expect(entries.length).toBe(35);
    expect(families.length).toBe(28);
    const loaders = families.find((f) => f.id === "components/shulker-loader");
    expect(loaders?.variants.map((v) => v.path.split("/").at(-1))).toEqual([
      "standard",
      "bottom-accessible",
      "chest-output",
    ]);
    const fans = families.find((f) => f.id === "components/animated-fan");
    expect(fans?.variants.map((v) => v.variant)).toEqual([
      "9 wide",
      "9 wide with control panel",
      "11 wide",
      "11 wide horizontal",
      "13 wide",
    ]);
    expect(resolveLibraryDocument("modules/item-filter", isBlock)?.title).toBe("Item filter");
    const elevator = resolveLibraryDocument("builds/multi-level-selection-panel", isBlock);
    expect(elevator?.title).toBe("Multi-floor elevator");
  });

  for (const entry of entries) {
    it(`parses and composes "${entry.path}" with 0 errors and 0 warnings`, () => {
      const doc = parseDocument(entry.text, { isBlock });
      expect(doc.errors).toEqual([]);
      expect(doc.warnings).toEqual([]);

      const scene = composeDocument(doc, {
        resolveSchematic: (path) => resolveLibraryDocument(path, isBlock),
        isBlock,
        isItem,
      });
      expect(scene.errors).toEqual([]);
      expect(scene.warnings).toEqual([]);
      expect(scene.cells.length).toBeGreaterThan(0);
    });
  }
});
