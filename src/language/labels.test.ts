import { expect, test } from "vite-plus/test";
import { resolveBlocks } from "../minecraft/blocks";
import { isBlock } from "../minecraft/resources";
import type { InsertNode } from "./ast";
import { setInsertOption } from "./ast-edit";
import { findCaretTarget } from "./caret-target";
import { composeDocument, type ScenePart } from "./compose";
import { formatDocument, reorderDocumentSections } from "./format";
import { parseDocument } from "./parser";

const LEGEND = "legend:\n  S = smooth_stone\n  G = glass\n\n";
const run = (source: string) => composeDocument(parseDocument(LEGEND + source), { isBlock });
const problems = (source: string) => {
  const { errors, warnings } = run(source);
  return [...errors, ...warnings].map(({ message }) => message.replace(/^Line \d+: /, ""));
};
const blocks = (source: string) => {
  const scene = run(source);
  expect(scene.errors).toEqual([]);
  return scene.cells.map(({ pos, cell }) => `${pos.join()} ${cell.id}`).sort();
};
/** The labels of parts, with those inside in brackets. */
const tree = (parts: ScenePart[]): string =>
  parts
    .map(({ label, copies, children }) => {
      const inside = children.length ? ` (${tree(children)})` : "";
      return label + (copies > 1 ? ` x${copies}` : "") + inside;
    })
    .join(", ");

const ROOM = `subcomponent "room":
  slice { plane: xz }:
    | S | S |

    as "walls"
    | G | . |

    | G | . |

    as "floor"
    | S | S |

`;

test("a slice with a label is placed where it is written, as an insert would", () => {
  const rows = "    | S | G |\n    | S | . |\n";
  const options = "at: [1, 0, 2], rotate: 90cw, repeat: { y: 3 }, repeat-gap: { y: 1 }";
  const defined = `subcomponent "a":
  slice "wall" { plane: xy }:
${rows}  insert G
  insert "wall" { ${options} }

build:
  insert "a"
`;
  const placed = `subcomponent "a":
  insert G
  slice as "wall" { plane: xy, ${options} }:
${rows}
build:
  insert "a"
`;
  expect(blocks(placed)).toEqual(blocks(defined));
  expect(blocks(placed)).toHaveLength(10);
  expect(tree(run(placed).parts)).toBe("a (glass, wall x3)");
});

test("in a stack, slices without a place of their own follow each other", () => {
  const source = `build { stack: x }:
  slice as "low" { plane: xy, repeat: 2 }:
    | S |
  shape as "high" { plane: xy, offset: [0, 1, 0] }:
    draw "rectangle" { params: { size: 1 }, block: G }
`;
  expect(blocks(source)).toEqual(["0,0,0 smooth_stone", "1,0,0 smooth_stone", "2,1,0 glass"]);
});

test("a stack goes down like the layers of a slice, and copies along", () => {
  const drop = (stack: string) => `subcomponent "drop" { stack: ${stack} }:
  slice as "shaft" { plane: xz, repeat: 2 }:
    | S |
  slice as "corner" { plane: xz }:
    | G |

    | S |
  insert "count" { repeat: 2, params: { water: repeat-index == 0 } }

build:
  insert "drop"
`;
  const count = `subcomponent "count":
  params:
    water = false

  insert water ? "water" : "glass"

`;
  const upwards = (stack: string) =>
    run(count + drop(stack))
      .cells.sort((a, b) => a.pos[1] - b.pos[1])
      .map(({ cell }) => cell.id);
  expect(upwards("y")).toEqual([
    "glass",
    "water",
    "smooth_stone",
    "glass",
    "smooth_stone",
    "smooth_stone",
  ]);
  expect(upwards("-y")).toEqual([
    "smooth_stone",
    "smooth_stone",
    "smooth_stone",
    "glass",
    "water",
    "glass",
  ]);
});

test("the parts of a build go by their labels", () => {
  const source = `subcomponent "post":
  slice { plane: xy }:
    | S |

build:
  insert "post" as "left" { repeat: { y: 2 } }
  insert "post" as "right" { at: [2, 0, 0] }
  insert G as "right" { at: [4, 0, 0] }
  shape as "roof" { plane: xz, at: [0, 3, 0] }:
    draw "rectangle" { params: { size: 2 }, block: S }
  insert "post" { at: [6, 0, 0] }
`;
  const { parts, instances } = run(source);
  expect(tree(parts)).toBe("left x2, right, right, roof, post");
  expect(new Set(parts.map(({ key }) => key)).size).toBe(5);
  expect(instances.map(({ label }) => label)).toEqual([
    "left",
    "right",
    "right",
    "roof",
    undefined,
  ]);
  const first = (LEGEND + source).slice(parts[0]!.source!.start, parts[0]!.source!.end);
  expect(first).toBe('"left"');
});

test("a label in a slice is for the layers up to the next one", () => {
  const { parts, cells } = run(`${ROOM}build:\n  insert "room"\n`);
  expect(tree(parts)).toBe("room (layer 1, walls, floor)");
  const at = (y: number) => cells.find(({ pos }) => pos[1] === y)!.part;
  expect([3, 2, 1, 0].map(at)).toEqual([
    "room\nlayer 1",
    "room\nwalls",
    "room\nwalls",
    "room\nfloor",
  ]);
});

test("layers are inside the slice they are in, if that is not all there is", () => {
  const source = ROOM.replace("slice {", 'slice as "all" {');
  expect(tree(run(`${source}build:\n  insert "room"\n`).parts)).toBe(
    "room (all (layer 1, walls, floor))",
  );
  expect(
    tree(run(`${ROOM.trimEnd()}\n  insert G { at: [5, 0, 0] }\n\nbuild:\n  insert "room"\n`).parts),
  ).toBe("room (slice (layer 1, walls, floor), glass)");
});

test("layers with the same label are one part", () => {
  const { parts } = run(`build:
  slice { plane: xz }:
    as "caps"
    | S |

    as "glass"
    | G |

    as "caps"
    | S |
`);
  expect(tree(parts)).toBe("caps, glass");
});

test("a mistake with a label says what to write", () => {
  const inBuild = (line: string) => problems(`build:\n  ${line}\n`);
  expect(inBuild('slice "a" as "b":\n    | S |')[0]).toContain('Write slice as "b" to place it');
  expect(inBuild('slice "a":\n    | S |')[0]).toContain('write slice as "a" to place it here');
  expect(inBuild("slice as wall:\n    | S |")[0]).toContain("as takes a label in quotes");
  expect(inBuild('insert S { at: [0, 0, 0] } as "a"')[0]).toContain("goes before the options");
  expect(inBuild('insert S as "a" at: 3')).toEqual(["unexpected text after the label."]);
  expect(inBuild('slice:\n    as "a":\n    | S |')).toEqual([
    'the label of a layer has no ":" after it.',
  ]);
  expect(inBuild('slice:\n    | S |\n    as "a"\n    | S |')[0]).toContain("leave a blank line");
  expect(inBuild('slice:\n    | S |\n\n    as "a"')).toEqual(['no layer follows the label "a".']);
  expect(problems('slice as "a":\n  | S |\n\nbuild:\n  insert S\n')[0]).toContain('slice "a"');
  expect(problems('slice "a" { at: [1, 0, 0] }:\n  | S |\n\nbuild:\n  insert "a"\n')[0]).toContain(
    "at is for where a slice is placed",
  );
});

test("a slice in a subcomponent that nothing inserts gets a warning", () => {
  const source = (insert: string) => `subcomponent "a":
  params:
    which = "wall"

  slice "wall" { plane: xy }:
    | S |

  insert ${insert}

build:
  insert "a"
`;
  expect(problems(source("G"))).toEqual([
    '"wall" is never inserted. Write slice as "wall" to place it here.',
  ]);
  expect(problems(source('"wall"'))).toEqual([]);
  expect(problems(source("which"))).toEqual([]);
});

test("formatting and sorting leave labels as they are", () => {
  const source = `${LEGEND}${ROOM}build:\n  insert "room" as "all of it"\n`;
  expect(formatDocument(source)).toBe(source);
  expect(reorderDocumentSections(source)).toBe(source);
  const placed = `subcomponent "a":
  insert G
  slice as "wall" { plane: xy, at: [1, 0, 0] }:
    | S |

build:
  insert "a"
`;
  expect(reorderDocumentSections(placed)).toBe(placed);
});

test("an option that the Composer adds goes after the label", () => {
  const source = `${LEGEND}build:\n  insert S as "a"\n`;
  const item = parseDocument(source).build!.items[0] as InsertNode;
  expect(setInsertOption(source, item, "at", "[1, 0, 0]")).toContain(
    `insert S as "a" { at: [1, 0, 0] }`,
  );
});

test("on the label of layers, all of those are pointed out", () => {
  const source = `${LEGEND}${ROOM}build:\n  insert "room"\n`;
  const doc = parseDocument(source);
  const scene = composeDocument(doc, { isBlock });
  const { blocks: placed } = resolveBlocks(scene.cells, scene.size);
  const target = findCaretTarget(doc, source.indexOf('"walls"') + 2, placed, scene.instances);
  expect(target?.label).toBe("walls");
  expect(target?.blocks).toHaveLength(2);
});
