import { describe, expect, it } from "vite-plus/test";
import { entries, families, resolveLibraryDocument } from "../catalog";
import { isItem } from "../items";
import { isBlock } from "../resources";
import { composeDocument } from "./compose";
import { parseDocument } from "./parser";

describe("migrated v2 schematic library", () => {
  it("loads all schematics organized into tiers and variant families", () => {
    expect(entries.length).toBe(28);
    expect(families.length).toBeGreaterThanOrEqual(20);
    const dpe = families.find((f) => f.id === "components/double-piston-extender");
    expect(dpe?.variants.map((v) => v.variant)).toEqual(["horizontal", "vertical"]);
    const loaders = families.find((f) => f.id === "modules/shulker-loader");
    expect(loaders?.variants.length).toBe(3);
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
