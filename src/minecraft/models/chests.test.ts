import { describe, expect, it } from "vite-plus/test";
import { resolveBlocks } from "../blocks";
import { chestDefinitions } from "./chests";
import { isBlock } from "../resources";
import { composeDocument } from "../../language/compose";
import { parseDocument } from "../../language/parser";

function drawn(cells: string) {
  const text = `# Test\n\nlegend:\n  Ch = chest\n  Cc = waxed_exposed_copper_chest\n  Tc = trapped_chest\n\nbuild:\n  slice { plane: xy }:\n    | ${cells} |\n`;
  const doc = parseDocument(text, { isBlock });
  const scene = composeDocument(doc, { isBlock, isItem: () => true });
  expect([...doc.errors, ...scene.errors]).toEqual([]);
  return resolveBlocks(scene.cells, scene.size).blocks.map(({ id }) => id);
}

describe("double chests", () => {
  it("joins two halves, for every kind of chest", () => {
    expect(drawn("Ch:se | Ch:sw")).toEqual([
      "double_chest_normal_right",
      "double_chest_normal_left",
    ]);
    expect(drawn("Tc:se | Tc:sw")[0]).toBe("double_chest_trapped_right");
    expect(drawn("Cc:se | Cc:sw")[0]).toBe("double_chest_copper_exposed_right");
  });

  it("takes the half from a state written in full", () => {
    expect(drawn("Cc:s[type=right] | Cc:s[type=left]")).toEqual(drawn("Cc:se | Cc:sw"));
  });

  it("does not join chests that differ", () => {
    expect(drawn("Ch:se | Tc:sw")).toEqual(["chest", "trapped_chest"]);
  });

  it("has a model for all it draws", () => {
    const known = chestDefinitions.map(([id]) => id);
    for (const cells of ["Ch:se | Ch:sw", "Tc:se | Tc:sw", "Cc:se | Cc:sw"])
      for (const id of drawn(cells)) expect(known).toContain(id);
  });
});
