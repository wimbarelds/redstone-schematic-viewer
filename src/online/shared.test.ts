import { describe, expect, it } from "vite-plus/test";
import { composeDocument } from "../language/compose";
import { parseDocument } from "../language/parser";
import { isPath, replacePaths, splitPath, usedPaths } from "./shared";

describe("shared paths", () => {
  it("knows paths, and whose they are", () => {
    expect(isPath("components/clock/fast")).toBe(true);
    for (const path of ["clock", "components", "components/a/b/c", "components/a b", "@x/builds/a"])
      expect(isPath(path)).toBe(false);
    expect(splitPath("@etho/builds/farm")).toEqual({ handle: "etho", path: "builds/farm" });
    expect(splitPath("builds/farm")).toBeUndefined();
  });

  it("finds and replaces the paths in a schematic", () => {
    const text = 'a = "components/x"\ninsert \'@etho/builds/y\' "stone"';
    expect(usedPaths(text)).toEqual(["components/x", "@etho/builds/y"]);
    expect(replacePaths(text, (path) => `@me/${path}`)).toContain('"@me/components/x"');
  });
});

describe("schematics by strangers", () => {
  it("does not hang on parts that double at every level", () => {
    const doc = (level: number) =>
      parseDocument(
        level
          ? `build:\n  insert "components/l${level - 1}" { at: [0, 0, 0] }\n  insert "components/l${level - 1}" { at: [0, 0, 0] }`
          : "# Empty",
      );
    const scene = composeDocument(doc(40), {
      resolveSchematic: (path) => doc(Number(path.match(/\d+$/)![0])),
    });
    expect(scene.errors.some(({ message }) => message.includes("inserts and shapes in all"))).toBe(
      true,
    );
  });

  it("does not hang on huge inventories", () => {
    for (const list of ['["stone"] >> pad(pow(10, 400))', '[stack("stone", pow(10, 400))]']) {
      const text = `legend:\n  S = stone\nbuild:\n  slice { plane: xy }:\n    | S 1 |\nnotes:\n  1 = { inventory: ${list} } Many`;
      expect(composeDocument(parseDocument(text)).errors).toHaveLength(1);
    }
  });
});
