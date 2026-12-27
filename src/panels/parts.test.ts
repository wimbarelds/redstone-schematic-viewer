import { describe, expect, it } from "vite-plus/test";
import { allBut, inSight, isWithin, withBlocks } from "./parts";
import { composeDocument, PART_SEPARATOR, type ScenePart } from "../language/compose";
import { parseDocument } from "../language/parser";

const isBlock = (id: string) => ["stone", "glass", "air"].includes(id);
const path = (...keys: string[]) => keys.join(PART_SEPARATOR);

const SOURCE = `# Test
layout: 3d

params:
  apart = false

legend:
  S = stone

slice "wall" { plane: xy }:
  | S | S |

subcomponent "panel":
  insert "wall"
  insert "glass" { at: [0, 1, 0] }

build:
  insert "panel" { repeat: { x: 2 } }
  insert "wall" { at: [0, 0, apart ? 5 : 1] }
  insert "wall" { at: [0, 0, apart ? 9 : 2], rotate: 180 }
`;

const compose = (source: string, paramOverrides = {}) => {
  const scene = composeDocument(parseDocument(source, { isBlock }), { isBlock, paramOverrides });
  expect(scene.errors).toEqual([]);
  return scene;
};
const outline = (parts: ScenePart[]): unknown[] =>
  parts.map(({ key, copies, children }) => [key, copies, outline(children)]);

describe("parts of a scene", () => {
  it("lists what each insert is made of", () => {
    expect(outline(compose(SOURCE).parts)).toEqual([
      [
        "panel",
        2,
        [
          ["wall", 1, []],
          ["glass", 1, []],
        ],
      ],
      ["wall", 1, []],
      ["wall#2", 1, []],
    ]);
  });

  it("gives every block the path of its part, also when repeated or rotated", () => {
    const { cells } = compose(SOURCE);
    const count = (part: string) => cells.filter((cell) => cell.part === part).length;
    expect(count(path("panel", "wall"))).toBe(4);
    expect(count(path("panel", "glass"))).toBe(2);
    expect(count("wall")).toBe(2);
    expect(count("wall#2")).toBe(2);
    expect(cells).toHaveLength(10);
  });

  it("keeps the same paths when a parameter moves the parts", () => {
    const paths = (scene: ReturnType<typeof compose>) =>
      new Set(scene.cells.map(({ part }) => part));
    expect(paths(compose(SOURCE, { apart: true }))).toEqual(paths(compose(SOURCE)));
  });
});

describe("showing and hiding parts", () => {
  it("hides what is inside a hidden part, and nothing else", () => {
    const hidden = new Set(["panel", path("outer", "wall")]);
    expect(inSight("panel", hidden)).toBe(false);
    expect(inSight(path("panel", "wall"), hidden)).toBe(false);
    expect(inSight("panel#2", hidden)).toBe(true);
    expect(inSight("outer", hidden)).toBe(true);
    expect(inSight(path("outer", "wall", "slice"), hidden)).toBe(false);
  });

  it("finds the blocks within a part", () => {
    expect(isWithin(path("panel", "wall"), "panel")).toBe(true);
    expect(isWithin("panel#2", "panel")).toBe(false);
    expect(isWithin(undefined, "panel")).toBe(false);
  });

  it("can show one part alone", () => {
    const { parts } = compose(SOURCE);
    expect([...allBut(parts, path("panel", "glass"))]).toEqual([
      path("panel", "wall"),
      "wall",
      "wall#2",
    ]);
    expect([...allBut(parts, "wall")]).toEqual(["panel", "wall#2"]);
  });

  it("leaves out parts without blocks", () => {
    const { parts } = compose(SOURCE);
    expect(outline(withBlocks(parts, [path("panel", "glass"), "wall"]))).toEqual([
      ["panel", 2, [["glass", 1, []]]],
      ["wall", 1, []],
    ]);
  });
});
