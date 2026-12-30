import { describe, expect, it } from "vite-plus/test";
import {
  allBut,
  inSight,
  isLocked,
  isWithin,
  lockStates,
  pathsOf,
  setLocked,
  setShown,
  sights,
  sourcesOf,
  tidy,
  uncover,
  atWork,
} from "./parts";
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

describe("where parts are written", () => {
  const written = (source: string, scene: ReturnType<typeof compose>) =>
    [...sourcesOf(scene.parts)].map(([path, { start, end, line }]) => [
      path.split(PART_SEPARATOR).join(" > "),
      line,
      source.slice(start, end),
    ]);

  it("is their definition, or the insert of what is defined elsewhere", () => {
    expect(written(SOURCE, compose(SOURCE))).toEqual([
      ["panel", 13, '"panel"'],
      ["panel > wall", 10, '"wall"'],
      ["panel > glass", 15, '"glass"'],
      ["wall", 10, '"wall"'],
      ["wall#2", 10, '"wall"'],
    ]);
  });

  it("is only known for what is in this schematic", () => {
    const source = `# Test\n\nbuild:\n  insert "some/panel"\n`;
    const resolveSchematic = () => parseDocument(SOURCE, { isBlock });
    const scene = composeDocument(parseDocument(source, { isBlock }), {
      isBlock,
      resolveSchematic,
    });
    expect(scene.parts[0]!.children.length).toBeGreaterThan(0);
    expect(written(source, scene)).toEqual([["some/panel", 4, '"some/panel"']]);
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

  describe("with parts inside parts", () => {
    const part = (key: string, ...children: ScenePart[]): ScenePart => ({
      key,
      label: key,
      copies: 1,
      children,
    });
    const listed = [part("box", part("front", part("a"), part("b")), part("back")), part("lamp")];
    // This air clears nothing, so it is not in the list.
    const all = [part("box", ...listed[0]!.children, part("air")), listed[1]!];
    const after = (...clicks: Array<[path: string, shown: boolean]>) =>
      clicks.reduce(
        (hidden, [at, shown]) => tidy(listed, setShown(all, hidden, at, shown)),
        new Set<string>(),
      );
    const seen = (hidden: Set<string>) => Object.fromEntries(sights(listed, hidden));
    const [front, back] = [path("box", "front"), path("box", "back")];
    const [a, b] = [path("box", "front", "a"), path("box", "front", "b")];

    it("hides and shows all that is inside a part along with it", () => {
      const inside = (sight: string) => ({
        box: sight,
        [front]: sight,
        [a]: sight,
        [b]: sight,
        [back]: sight,
        lamp: "shown",
      });
      expect(seen(after(["box", false]))).toEqual(inside("hidden"));
      expect(seen(after([a, false], ["box", false], ["box", true]))).toEqual(inside("shown"));
    });

    it("tells when only some of a part is in sight", () => {
      expect(seen(after([a, false]))).toMatchObject({
        box: "mixed",
        [front]: "mixed",
        [b]: "shown",
        [back]: "shown",
      });
    });

    it("shows a single part inside a hidden one", () => {
      const hidden = after(["box", false], [a, true]);
      expect(seen(hidden)).toMatchObject({
        box: "mixed",
        [front]: "mixed",
        [a]: "shown",
        [b]: "hidden",
        [back]: "hidden",
      });
      expect(hidden).toEqual(new Set([b, back, path("box", "air")]));
    });

    it("takes a part to be hidden or shown once all that is inside it is", () => {
      expect(after([a, false], [b, false])).toEqual(new Set([front]));
      expect(after([a, false], [b, false], [back, false])).toEqual(new Set(["box"]));
      expect(after(["box", false], [front, true], [back, true])).toEqual(new Set());
    });
  });

  it("leaves out parts that do nothing", () => {
    const { parts } = compose(SOURCE);
    expect(outline(atWork(parts, [path("panel", "glass"), "wall"]))).toEqual([
      ["panel", 2, [["glass", 1, []]]],
      ["wall", 1, []],
    ]);
  });
});

describe("blocks that other parts cover", () => {
  const LAYERED = `# Test
layout: 3d

legend:
  S = stone
  G = glass

slice "corner" { plane: xy }:
  | . | G |

subcomponent "box":
  insert "stone" { repeat: { x: 4 } }

build { overlap: replace, overlap-mode: non-air }:
  insert "box" { rotate: 180 }
  insert "glass" { at: [0, 0, 0] }
  insert "corner" { at: [1, 0, 0], overlap-mode: bounding-box }
  insert "air" { at: [3, 0, 0] }
  insert "dirt" { at: [0, 0, 0], overlap: keep }
`;
  const known = (id: string) => isBlock(id) || id === "dirt";
  const scene = composeDocument(parseDocument(LAYERED, { isBlock: known }), { isBlock: known });
  /** What is seen from left to right, with these parts hidden. */
  const row = (hidden: Set<string>) => {
    const shows = (part = "") => inSight(part, hidden);
    const seen = uncover(scene, shows).filter(({ part }) => shows(part));
    return [0, 1, 2, 3].map((x) => seen.find(({ pos }) => pos[0] === x)?.cell.id ?? "-").join(" ");
  };

  it("leaves the build as it is with nothing hidden", () => {
    expect(scene.errors).toEqual([]);
    expect(row(new Set())).toBe("glass - glass -");
  });

  it("shows all of a part that is alone", () => {
    expect(row(allBut(scene.parts, "box"))).toBe("stone stone stone stone");
    expect(row(allBut(scene.parts, "dirt"))).toBe("dirt - - -");
  });

  it("shows the next block below a hidden part", () => {
    expect(row(new Set(["glass"]))).toBe("stone - glass -");
    expect(row(new Set(["glass", "box"]))).toBe("dirt - glass -");
    expect(row(new Set(["corner"]))).toBe("glass stone stone -");
  });
  it("lists air that clears something, and shows what was there when it is hidden", () => {
    const keys = (paths: Iterable<string>) => atWork(scene.parts, paths).map(({ key }) => key);
    expect(keys(pathsOf(scene))).toEqual(["box", "glass", "corner", "air", "dirt"]);
    expect(row(new Set(["air"]))).toBe("glass - glass stone");

    const nothing = compose(SOURCE + '  insert "air" { at: [0, 8, 0], overlap: replace }\n');
    expect(nothing.parts.at(-1)!.key).toBe("air");
    expect(pathsOf(nothing).has("air")).toBe(false);
  });
});

describe("locked parts", () => {
  const { cells } = compose(`# Test
legend:
  S = stone
slice "wall" { plane: xy, locked: true }:
  | S |
subcomponent "room":
  insert "wall"
  insert "stone" { at: [1, 0, 0] }
build:
  insert "room"
  insert "glass" { at: [0, 0, 4], locked: true }
`);
  const states = (locks: Map<string, boolean>) => Object.fromEntries(lockStates(cells, locks));
  const wall = path("room", "wall");
  const stone = path("room", "stone");

  it("starts as the schematic has it", () => {
    expect(states(new Map())).toEqual({
      room: "mixed",
      [wall]: "locked",
      [stone]: "unlocked",
      glass: "locked",
    });
  });

  it("locks and unlocks all of a part, and what is in it by itself", () => {
    const all = setLocked(cells, new Map(), "room", true);
    expect(states(all)).toMatchObject({ room: "locked", [stone]: "locked", glass: "locked" });
    const but = setLocked(cells, all, stone, false);
    expect(states(but)).toMatchObject({ room: "mixed", [wall]: "locked", [stone]: "unlocked" });
    expect(cells.map((cell) => isLocked(cell, but))).toEqual([true, false, true]);
    expect(states(setLocked(cells, but, "room", false))).toMatchObject({ room: "unlocked" });
  });

  it("goes along with the schematic again when it says the same", () => {
    const open = setLocked(cells, new Map(), "glass", false);
    expect([...open]).toEqual([["glass", false]]);
    expect(setLocked(cells, open, "glass", true).size).toBe(0);
  });
});
