import { describe, expect, it, test } from "vite-plus/test";
import { resolveBlocks } from "../minecraft/blocks";
import { allItemIds, isItem } from "../minecraft/items";
import { allBlockIds, blockstateProperties, isBlock } from "../minecraft/resources";
import { listMaterials } from "../minecraft/materials";
import { partsOf } from "./ast";
import { findCaretTarget } from "./caret-target";
import { getCompletions } from "./completions";
import { composeDocument } from "./compose";
import { reorderDocumentSections } from "./format";
import { TOKEN_CLASSES, tokenizeSchematic } from "./highlight";
import { parseDocument } from "./parser";
import { readNames, renameDefinition } from "./references";

const parse = (text: string) => parseDocument(text, { isBlock });

function compose(text: string, library: Record<string, string> = {}) {
  return composeDocument(parse(text), {
    isBlock,
    isItem,
    resolveSchematic: (path) => (library[path] ? parse(library[path]) : undefined),
  });
}
const messages = (text: string, library?: Record<string, string>) =>
  compose(text, library).errors.map(({ message }) => message);

/** Draws a scene from above, with the first letter of each block. */
function plan(text: string, library?: Record<string, string>, level = 0) {
  const { size, cells, errors } = compose(text, library);
  expect(errors).toEqual([]);
  const rows = Array.from({ length: size[2] }, () => Array.from({ length: size[0] }, () => "."));
  for (const { pos, cell } of cells) if (pos[1] === level) rows[pos[2]]![pos[0]] = cell.id[0]!;
  return rows.map((row) => row.join(""));
}
/** A document of one shape, with these lines from line 3. */
const shape = (...lines: string[]) =>
  `build:\n  shape { plane: xz }:\n${lines.map((l) => `    ${l}\n`).join("")}`;

describe("drawing shapes", () => {
  it("fills all of it, only the inside, only the edge or both with their own", () => {
    const size = "params: { size: 4 }";
    expect(plan(shape(`draw "rectangle" { ${size}, block: stone }`))).toEqual(
      Array(4).fill("ssss"),
    );
    expect(plan(shape(`draw "rectangle" { ${size}, fill: stone }`))).toEqual([
      "....",
      ".ss.",
      ".ss.",
      "....",
    ]);
    expect(plan(shape(`draw "rectangle" { ${size}, border: glass }`))).toEqual([
      "gggg",
      "g..g",
      "g..g",
      "gggg",
    ]);
    expect(plan(shape(`draw "rectangle" { ${size}, fill: stone, border: glass }`))).toEqual([
      "gggg",
      "gssg",
      "gssg",
      "gggg",
    ]);
  });

  it("punches a hole in the middle, which can have a border", () => {
    const base = 'draw "rectangle" { params: { size: 7 }, block: stone }';
    const hole = 'punch "rectangle" { params: { size: 3 }';
    expect(plan(shape(base, `${hole} }`))[3]).toBe("ss...ss");
    expect(plan(shape(base, `${hole}, border: glass }`))).toEqual([
      "sssssss",
      "sgggggs",
      "sg...gs",
      "sg...gs",
      "sg...gs",
      "sgggggs",
      "sssssss",
    ]);
  });

  it("repeats a line, with rings around the same middle or copies in a row", () => {
    const ring = 'draw "diamond" { repeat: 3, params: { size: 7 - 2 * repeat-index }';
    const blocks = "border: [stone, glass, dirt][repeat-index]";
    expect(plan(shape(`${ring}, ${blocks} }`))).toEqual([
      "...s...",
      "..sgs..",
      ".sgdgs.",
      "sgd.dgs",
      ".sgdgs.",
      "..sgs..",
      "...s...",
    ]);
    const row = 'punch "rectangle" { repeat: 3, params: { size: 1 }, at: [1 + 2 * repeat-index, 1]';
    expect(
      plan(shape('draw "rectangle" { params: { size: [7, 3] }, block: stone }', `${row} }`)),
    ).toEqual(["sssssss", "s.s.s.s", "sssssss"]);
    // Polygons too, and the count can be a formula.
    expect(
      plan(
        shape("draw polygon [[0, repeat-index], [repeat-index, 0]] { repeat: 1 + 2, block: dirt }"),
      ),
    ).toEqual(["ddd", "dd.", "d.."]);
    const none = shape(
      'draw "circle" { params: { size: 1 }, block: stone }',
      `${ring}, ${blocks} }`,
    );
    expect(plan(none.replace("repeat: 3", "repeat: 0"))).toEqual(["s"]);
  });

  it("can fill a hole again, and can have holes elsewhere", () => {
    expect(
      plan(
        shape(
          'draw "rectangle" { params: { size: 5 }, block: stone }',
          'punch "rectangle" { params: { size: 3 } }',
          'draw "rectangle" { params: { size: 1 }, block: glass }',
          'punch "rectangle" { params: { size: 1 }, at: [0, 4] }',
        ),
      ),
    ).toEqual(["sssss", "s...s", "s.g.s", "s...s", ".ssss"]);
  });

  it("puts no border where the shape does not go", () => {
    const text = shape(
      'draw "rectangle" { params: { size: 4 }, block: stone }',
      'punch "rectangle" { params: { size: 2 }, at: [3, 1], border: glass }',
    );
    expect(plan(text)).toEqual(["ssgg", "ssg.", "ssg.", "ssgg"]);
  });

  it("puts a polygon where its points are, and can move it", () => {
    const base = 'draw "rectangle" { params: { size: 5 }, block: stone }';
    const small = "draw polygon [[0, 0], [1, 0], [1, 1], [0, 1]]";
    expect(plan(shape(base, `${small} { block: glass }`))[0]).toBe("ggsss");
    expect(plan(shape(base, `${small} { block: glass, at: [3, 4] }`))).toEqual([
      "sssss",
      "sssss",
      "sssss",
      "sssss",
      "sssgg",
      "...gg",
    ]);
  });

  it("joins a diagonal border if asked", () => {
    const draw = 'draw "diamond" { params: { size: 5 }, border: stone';
    expect(plan(shape(`${draw} }`))).toEqual(["..s..", ".s.s.", "s...s", ".s.s.", "..s.."]);
    expect(plan(shape(`${draw}, diagonals: joined }`))).toEqual([
      "..s..",
      ".sss.",
      "ss.ss",
      ".sss.",
      "..s..",
    ]);
  });

  it("lies in the plane it is given, with y going up", () => {
    const text = (plane: string) =>
      `shape "a" { plane: ${plane} }:\n  draw polygon [[0, 0], [2, 0], [0, 1]] { block: stone }`;
    const at = (plane: string) => compose(text(plane)).cells.map(({ pos }) => pos.join());
    expect(compose(text("xy")).size).toEqual([3, 2, 1]);
    expect(at("xy")).toContain("2,0,0");
    expect(at("xy")).not.toContain("2,1,0");
    expect(compose(text("xz")).size).toEqual([3, 1, 2]);
    expect(at("xz")).toContain("0,0,1");
    expect(compose(text("zy")).size).toEqual([1, 2, 3]);
    expect(at("zy")).toContain("0,0,2");
  });

  it("clears with air, and reads blocks with a state", () => {
    const text = shape(
      'draw "rectangle" { params: { size: 3 }, block: "oak_slab:u" }',
      'draw "rectangle" { params: { size: 1 }, block: air }',
    );
    const { cells, errors } = compose(text);
    expect(errors).toEqual([]);
    expect(cells).toHaveLength(8);
    expect(cells[0]!.cell).toMatchObject({ id: "oak_slab", dir: "u" });
  });
});

const RING = `shape "ring":
  params:
    size = 7
    hole = 3
  draw "rectangle" { params: { size: size } }
  punch "rectangle" { params: { size: hole } }
`;

describe("shapes of your own", () => {
  it("are used with their holes, and take params", () => {
    const text = `${RING}
shape "fountain" { plane: xz }:
  draw "ring" { params: { hole: 5 }, border: glass }
  draw "rectangle" { params: { size: 5 }, block: water }

build:
  insert "fountain"
`;
    expect(plan(text)).toEqual(["ggggggg", ...Array(5).fill("gwwwwwg"), "ggggggg"]);
    expect(
      plan(text.replace("hole: 5", "size: 5, hole: 1").replace(/ {2}draw "rec.*water.*\n/, "")),
    ).toEqual(["ggggg", "ggggg", "gg.gg", "ggggg", "ggggg"]);
  });

  it("can use blocks and other shapes from their params", () => {
    const text = `shape "floor" { plane: xz }:
  params:
    size = 3
    ground = stone
    outline = "rectangle"
  derived:
    inner = size - 2
  draw outline { params: { size: size }, block: ground }
  draw "circle" { params: { size: inner }, block: glass }

build:
  insert "floor" { params: { size: 5, ground: dirt, outline: "diamond" } }
`;
    expect(plan(text)).toEqual(["..d..", ".ggg.", "dgggd", ".ggg.", "..d.."]);
  });

  it("keep their own blocks where they are not given others", () => {
    const text = (options: string, plane = " { plane: xz }") => `shape "dot" { plane: xz }:
  draw "rectangle" { params: { size: 5 }, block: gold_block }
  draw "rectangle" { params: { size: 3 }, block: air }
  draw "rectangle" { params: { size: 1 }, block: stone }

shape "a"${plane}:
  draw "rectangle" { params: { size: 5 }, block: dirt }
  draw "dot"${options}

build:
  insert "a"
`;
    // Where it has been cleared, it clears what is below it too.
    expect(plan(text(""))).toEqual(["ggggg", "g...g", "g.s.g", "g...g", "ggggg"]);
    expect(plan(text(" { border: water }"))[1]).toBe("w...w");
    expect(plan(text(" { fill: water }"))).toEqual(["ggggg", ...Array(3).fill("gwwwg"), "ggggg"]);
    expect(plan(text(" { block: water }"))).toEqual(Array(5).fill("wwwww"));
    const flatless = text("", "").replace(/ {2}draw .*dirt.*\n/, "");
    expect(messages(flatless)[0]).toContain('needs a plane, such as shape "a" { plane: xz }');
  });

  it("keep their own blocks from another schematic, which then needs a plane too", () => {
    const library = {
      castle:
        'shape "dot" { plane: xz }:\n  draw "rectangle" { params: { size: 2 }, block: stone }\n',
    };
    const text = `imports:
  castle = "castle"

shape "a" { plane: xz }:
  draw "castle.dot"

build:
  insert "a"
`;
    expect(plan(text, library)).toEqual(["ss", "ss"]);
    expect(messages(text.replace(" { plane: xz }", ""), library)).toEqual([
      'Line 4: a shape needs a plane, such as shape "a" { plane: xz } to lie flat (or xy or zy to stand up).',
    ]);
  });

  it("replace a ready-made shape of the same name", () => {
    const text = `shape "circle":
  draw "rectangle" { params: { size: 2 } }

build:
  shape { plane: xz }:
    draw "circle" { block: stone }
`;
    expect(plan(text)).toEqual(["ss", "ss"]);
  });

  it("come from other schematics", () => {
    const library = { "components/castle": `# Castle\n\n${RING}` };
    const text = `imports:
  castle = "components/castle"

shape "keep" { plane: xz }:
  draw "castle.ring" { params: { size: 5 }, block: stone }

build:
  insert "keep" { repeat: { y: 2 } }
`;
    expect(plan(text, library, 1)).toEqual(["sssss", "s...s", "s...s", "s...s", "sssss"]);
    expect(messages(text.replace("castle.ring", "castle.gate"), library)[0]).toContain(
      '"components/castle" has no shape "gate" (it has "ring")',
    );
  });

  it("are placed as written in a build or a subcomponent, with the names that are known there", () => {
    const text = `subcomponent "tower":
  params:
    size = 3
  shape { plane: xz }:
    derived:
      wide = size + 1
    draw "rectangle"
      { params: { size: wide }, border: stone }

build:
  insert "tower" { params: { size: 4 }, repeat: { y: 2 } }
  shape { plane: xz, at: [1, 0, 1] , overlap: replace, overlap-mode: non-air }:
    draw "rectangle" { params: { size: 2 }, block: glass }
`;
    expect(plan(text)).toEqual(["sssss", "sgg.s", "sgg.s", "s...s", "sssss"]);
  });
});

test("an octagon can be written on several lines, as in the help", () => {
  const text = `shape "octagon" { plane: xz }:
  params:
    width = 9
    height = width
    corner = width * 0.3 >> round
  draw polygon [
    # Clockwise from the top left
    [corner, 0], [width - 1 - corner, 0],
    [width - 1, corner], [width - 1, height - 1 - corner],
    [width - 1 - corner, height - 1], [corner, height - 1],
    [0, height - 1 - corner], [0, corner]
  ] { block: stone }
  punch
    polygon [[4, 4], [4, 4]]
`;
  const rows = plan(text);
  expect(rows[0]).toBe("...sss...");
  expect(rows[4]).toBe("ssss.ssss");
  const ready = shape('draw "octagon" { block: stone }', 'punch "circle" { params: { size: 1 } }');
  expect(rows).toEqual(plan(ready));
});

describe("shapes in an insert", () => {
  const build = (...lines: string[]) => `build:\n${lines.map((l) => `  ${l}\n`).join("")}`;

  it("need no shape of their own", () => {
    const line =
      'insert "rectangle" { plane: xz, params: { size: [4, 3] }, fill: stone, border: glass }';
    expect(plan(build(line))).toEqual(["gggg", "gssg", "gggg"]);
  });

  it("lie along the axes of their plane, in that order", () => {
    const size = (plane: string) =>
      compose(
        build(`insert "rectangle" { plane: ${plane}, params: { size: [4, 3] }, block: stone }`),
      ).size;
    expect(size("xz")).toEqual([4, 1, 3]);
    expect(size("xy")).toEqual([4, 3, 1]);
    expect(size("zy")).toEqual([1, 3, 4]);
  });

  it("can be other blocks and another size in each copy", () => {
    const { cells, errors } = compose(
      build(
        'insert "rectangle" { plane: xz, params: { size: [2, 1] }, repeat: { y: 3 },',
        "  block: repeat-index >> even ? stone : glass }",
      ),
    );
    expect(errors).toEqual([]);
    const at = (y: number) => cells.filter(({ pos }) => pos[1] === y).map(({ cell }) => cell.id);
    expect([0, 1, 2].map(at)).toEqual([
      ["stone", "stone"],
      ["glass", "glass"],
      ["stone", "stone"],
    ]);
  });

  it("give blocks to an outline, and others to a shape that has some", () => {
    const pad =
      'shape "pad" { plane: xz }:\n  draw "rectangle" { params: { size: 3 }, block: dirt }\n\n';
    expect(plan(pad + build('insert "pad" { border: glass }'))).toEqual(["ggg", "gdg", "ggg"]);
    expect(compose(pad + build('insert "pad" { plane: xy, border: glass }')).size).toEqual([
      3, 3, 1,
    ]);
    const ring = build('insert "ring" { plane: xz, params: { size: 3, hole: 1 }, block: stone }');
    expect(plan(`${RING}\n${ring}`).join("")).toContain("s");
    const library = { castle: `${RING}` };
    const imported = 'imports:\n  castle = "castle"\n\n';
    const tower = build('insert "castle.ring" { plane: xz, block: stone }');
    expect(plan(imported + tower, library).join("")).toContain("s");
  });

  it("say what is missing or does not fit", () => {
    const first = (line: string) => messages(build(line))[0];
    expect(first('insert "circle" { block: stone }')).toContain(
      'Line 2: a shape needs a plane, such as insert "circle" { plane: xz }',
    );
    expect(first('insert "circle" { plane: xz }')).toContain('"circle" is only an outline');
    expect(first('insert "stone" { border: glass }')).toBe(
      'Line 2: "border" is for a shape, which "stone" is not.',
    );
    expect(first('insert "circle" { plane: xz, block: stone, fill: glass }')).toContain(
      "use fill and border instead",
    );
    expect(first('insert "circle" { plane: xz, block: 3 }')).toContain("expected a block");
    expect(first('insert "circle" { plane: xz, block: ston }')).toContain("ston");
  });
});

describe("mistakes in shapes", () => {
  const first = (...lines: string[]) => messages(shape(...lines))[0] ?? "";

  it("are explained", () => {
    expect(first('draw "blob" { block: stone }')).toContain(
      'unknown shape "blob" (there are "rect',
    );
    expect(first("draw circle { block: stone }")).toBe(
      'Line 3: a shape is written in quotes: draw "circle".',
    );
    expect(first('draw "circle" { block: stone, border: glass }')).toBe(
      "Line 3: block is for all of it, so use fill and border instead.",
    );
    expect(first('draw "circle" { block: { fill: stone } }')).toBe(
      'Line 3: write fill and border without block, as in draw "circle" { fill: smooth_stone, border: glass }.',
    );
    expect(first('draw "circle" { block: stone, colour: 3 }')).toContain('no option "colour"');
    expect(first('draw "circle" { params: { sise: 3 }, block: stone }')).toContain(
      '"circle" has no parameter "sise"',
    );
    expect(first('draw "circle" { params: { width: 5, height: 3 }, block: stone }')).toBe(
      'Line 3: "circle" has one size instead of a width and a height, such as size: [5, 3].',
    );
    expect(first('draw "circle" { params: { size: [5, 3, 1] }, block: stone }')).toContain(
      "or two such as [9, 5], not [5, 3, 1]",
    );
    expect(first('draw "circle" { params: { size: 0 }, block: stone }')).toContain(
      '"size" of "circle" must be a number from 1 to 1000, or two such as [9, 5], not 0',
    );
    expect(first('draw "circle" { block: stone, diagonals: yes }')).toContain("open or joined");
    expect(first('punch "circle"', 'draw "circle" { block: stone }')).toContain("nothing above");
    expect(first('draw "circle" { block: stone }', 'punch "circle" { block: dirt }')).toContain(
      "only takes a border",
    );
    expect(first("draw polygon { block: stone }")).toContain("polygon needs a list of points");
    expect(first("draw polygon ([0, 0], [2, 0]) { block: stone }")).toContain("list of points");
    expect(first("draw polygon [[0, 0], [2, 0, 1]] { block: stone }")).toContain("list of points");
    expect(first("draw polygon [[0, 0], [2000, 0]] { block: stone }")).toContain("1000 blocks");
    expect(first('draw "circle" { block: stone, at: [1, 2, 3] }')).toContain("two numbers");
    const repeated = (repeat: string, size = "9") =>
      messages(
        shape(`draw "circle" { repeat: ${repeat}, params: { size: ${size} }, block: stone }`),
      );
    expect(repeated("{ x: 3 }")).toEqual([
      "Line 3: repeat in a shape takes one number, from 0 to 1000. The other options can use repeat-index to make each copy different.",
    ]);
    expect(repeated("[{ count: 3, step: [1, 0, 1] }]")[0]).toContain("takes one number");
    expect(repeated("-1")[0]).toContain("from 0 to 1000, not -1.");
    expect(repeated('"a"')[0]).toContain("from 0 to 1000, not string.");
    // Every copy has it, but it is one mistake.
    expect(repeated("3", "sise")).toHaveLength(1);
    const corner = (width: string) =>
      messages(shape(`draw "octagon" { params: { size: ${width}, corner: 20 }, block: stone }`));
    expect(corner("9")).toEqual([
      "Line 3: a corner of 20 is too large for 9 by 9 blocks (it can be 4 at most).",
    ]);
    // This can be right for other values, if it were a param.
    expect(corner("4 + 5")).toEqual([]);
    expect(corner("41")).toEqual([]);
    expect(first("draw")).toContain('draw needs a shape, such as draw "circle"');
    expect(first("params:", "  a = 1", 'draw "circle" { block: stone }')).toContain(
      "without a name",
    );
    expect(first('insert "stone"')).toContain('expected "params:", "derived:", "draw", or "punch"');
  });

  it("are explained for shapes that use each other", () => {
    expect(messages('shape "a" { plane: xz }:\n  draw "a" { block: stone }\n')).toEqual([
      'Line 2: shape "a" cannot draw itself.',
    ]);
    const later =
      'shape "a" { plane: xz }:\n  draw "b" { block: stone }\n\nshape "b":\n  draw "circle"\n';
    expect(messages(later)).toEqual(['Line 2: shape "b" is used before it is declared (line 4).']);
    expect(messages(`${RING}\nbuild:\n  insert "ring"\n`)[0]).toContain(
      'Line 9: shape "ring" is only an outline. Give it blocks and a plane: insert "ring" {',
    );
    expect(messages('build:\n  insert "circle"\n')[0]).toContain('"circle" is only an outline');
    expect(messages(`slice "ring":\n  | stone |\n\n${RING}`)[0]).toContain("already defined");
  });
});

describe("a schematic without a build", () => {
  const PARTS = `# Castle
${RING}
shape "gate" { plane: xz }:
  draw "rectangle" { params: { size: 2 }, block: stone }

subcomponent "post":
  insert "dirt" { repeat: { y: 3 } }
`;

  it("shows all its parts next to each other", () => {
    const { cells, parts, errors, legend } = compose(PARTS);
    expect(errors).toEqual([]);
    expect(parts.map(({ label }) => label)).toEqual(["ring", "gate", "post"]);
    const samples = cells.filter(({ cell }) => cell.sample);
    expect(samples).toHaveLength(7 * 7 - 3 * 3);
    // An outline has no blocks to collect.
    const materials = listMaterials(
      cells.map(({ cell }) => cell),
      legend,
    );
    expect(materials.map(({ id, count }) => `${id} ${count}`)).toEqual(["stone 4", "dirt 3"]);
  });

  it("reports what is wrong with a part once", () => {
    const text = PARTS.replace('insert "dirt"', 'insert "durt"');
    expect(messages(text)).toHaveLength(1);
  });

  it("can only be placed by its parts, unless there is one", () => {
    const text = 'imports:\n  castle = "castle"\n\nbuild:\n  insert castle\n';
    expect(messages(text, { castle: PARTS })).toEqual([
      'Line 5: "castle" has no build to place. Insert one of its parts: "castle.post", "castle.gate".',
    ]);
    expect(messages(text, { castle: RING })[0]).toContain("Its shapes are outlines");
    expect(messages(text, { castle: `${PARTS}\nbuild:\n  insert "gate"\n` })).toEqual([]);
    const parted = text.replace("insert castle", 'insert "castle.gate"');
    expect(plan(parted, { castle: PARTS })).toEqual(["ss", "ss"]);
  });

  it("asks for one if it has something that only a build can place, and shows it already", () => {
    for (const before of ["", RING]) {
      const text = `legend:\n  S = stone\n\n${before}\nslice { plane: xz }:\n  | S |\n`;
      const { errors, cells } = compose(text);
      expect(errors.map(({ message }) => message)).toEqual([
        expect.stringContaining("a slice without a name goes in build:"),
      ]);
      expect(cells.filter(({ cell }) => cell.id === "stone")).toHaveLength(1);
    }
    expect(messages("# Nothing yet")).toEqual(["There is no build:, so there is nothing to show."]);
  });
});

describe("the editor", () => {
  const TEXT = `${RING}
shape "floor" { plane: xz }:
  draw "ring" { params: { size: 9 }, fill: stone, border: glass, diagonals: joined }
  punch polygon [[1, 1], [2, 1]]
  draw "circle" { params: { size: 3 }, block: dirt }

build:
  insert "floor"
`;

  it("colours the words of a shape", () => {
    const { from, to, cls } = tokenizeSchematic(TEXT, { doc: parse(TEXT), isBlock });
    const coloured = Array.from(from, (start, i) => [
      TEXT.slice(start, to[i]),
      TOKEN_CLASSES[cls[i]!],
    ]).map((token) => token.join(" "));
    for (const token of [
      "shape keyword",
      "params keyword",
      "size variable",
      "draw keyword",
      "punch keyword",
      "polygon function",
      '"ring" string',
      "block property",
      "stone block",
      "joined string",
    ])
      expect(coloured).toContain(token);
  });

  it("knows what the names are", () => {
    const { references, mentions } = readNames(parse(TEXT));
    const uses = references
      .filter(({ declares }) => !declares)
      .map(({ definition: { kind, name, within } }) => [kind, name, within].join(" ").trim());
    expect(uses).toEqual([
      'param size shape "ring"',
      'param hole shape "ring"',
      "shape ring",
      'param size shape "ring"',
      "shape floor",
    ]);
    const others = mentions.map(({ kind, name, of }) => [kind, name, of].join(" ").trim());
    for (const mention of [
      "shape rectangle",
      "shape polygon",
      "shape circle",
      "shape-param size",
      "option block draw",
      "option fill draw",
      "option diagonals draw",
      "value joined diagonals",
      "word glass",
    ])
      expect(others).toContain(mention);
  });

  it("renames a shape and its params everywhere, but not to what is already in use", () => {
    const doc = parse(TEXT);
    const find = (name: string) =>
      readNames(doc).references.find(({ definition }) => definition.name === name)!.definition;
    const renamed = renameDefinition(doc, find("ring"), "band", isBlock);
    expect(renamed).toMatchObject({ changes: [{ text: "band" }, { text: "band" }] });
    expect(renameDefinition(doc, find("ring"), "circle", isBlock)).toHaveProperty("problem");
    const param = renameDefinition(doc, find("size"), "width", isBlock);
    expect(param).toHaveProperty("changes.length", 3);
  });

  it("shows what a line drew, or the whole shape for a hole", () => {
    const doc = parse(TEXT);
    const scene = composeDocument(doc, { isBlock, isItem });
    const { blocks } = resolveBlocks(scene.cells, scene.size);
    const at = (text: string) =>
      findCaretTarget(doc, TEXT.indexOf(text) + 1, blocks, scene.instances);
    expect(at('draw "circle"')).toMatchObject({ label: "draw" });
    expect(at('draw "circle"')!.blocks.every(({ id }) => id === "dirt")).toBe(true);
    expect(at("punch polygon")!.blocks).toHaveLength(blocks.length);
  });

  it("puts the sections of a shape in order, with the lines of a polygon together", () => {
    const text = `shape "a":
  draw polygon [
    [0, 0], [4, 0]
  ]
  punch "circle" {
    params: { size: 1 }
  }
  draw "circle"

  params:
    size = 3
`;
    expect(parse(text).errors.map(({ fix }) => fix)).toEqual(["section-order"]);
    const ordered = reorderDocumentSections(text);
    expect(parse(ordered).errors).toEqual([]);
    expect(ordered).toBe(`shape "a":
  params:
    size = 3

  draw polygon [
    [0, 0], [4, 0]
  ]
  punch "circle" {
    params: { size: 1 }
  }
  draw "circle"
`);
  });

  it("suggests what fits", () => {
    const library = parse(`${RING}\nsubcomponent "post":\n  insert "stone"\n`);
    const labels = (before: string, after = "", explicit = false) => {
      const start = `imports:\n  castle = "castle"\n\n${RING}\nshape "floor" { plane: xz }:\n`;
      const source = start + before + after;
      return getCompletions(source, start.length + before.length, {
        doc: parse(source),
        blockIds: allBlockIds,
        itemIds: allItemIds,
        blockProps: blockstateProperties,
        libraryEntries: () => [],
        resolveLibraryParts: () => partsOf(library),
        explicit,
      })?.items.map(({ label }) => label);
    };
    expect(labels("  d")).toContain("draw");
    expect(labels("  p")?.slice(0, 2)).toEqual(["punch", "params:"]);
    const inline = labels(
      '  draw "ring" { block: stone }\n\nbuild:\n  shape { plane: xz }:\n    p',
    );
    expect(inline).toContain("punch");
    expect(inline).not.toContain("params:");
    expect(labels("  draw polygon [[0, 0], [4, 0]] { ", "", true)).not.toContain("params");
    const names = labels('  draw "');
    expect(names).toEqual(["ring", "rectangle", "diamond", "octagon", "circle", "castle.ring"]);
    expect(labels("  draw po")).toContain("polygon");
    expect(labels('  draw "ring" { params: { ')).toEqual(["size", "hole"]);
    expect(labels('  draw "octagon" { params: { ')).toEqual(["size", "corner"]);
    expect(labels('  draw "ring" { params: { size: 3 }, b')).toContain("block");
    expect(labels('  draw "ring" { ', "", true)).toEqual(
      expect.arrayContaining(["block", "fill", "border"]),
    );
    expect(labels('  draw "ring" { fill: smooth_st')).toContain("smooth_stone");
    expect(labels('  draw "ring" { r')).toContain("repeat");
    expect(labels('  punch "ring" { r')).toContain("repeat");
    expect(labels('  draw "ring" { repeat: 3, params: { size: 9 - rep')).toContain("repeat-index");
    expect(labels('  punch "ring" { b')).toContain("border");
    expect(labels('  punch "ring" { b')).not.toContain("block");
    expect(labels("  draw polygon [\n    [0, 0]\n  ] { d")).toContain("diagonals");
    expect(labels('  draw "ring" { diagonals: ')).toEqual(["open", "joined"]);
    const inserted = labels('  draw "ring" { block: stone }\n\nbuild:\n  insert "');
    expect(inserted).toContain("floor");
    expect(inserted).toContain("castle.post");
    // Outlines too, as an insert can give them blocks.
    expect(inserted).toEqual(expect.arrayContaining(["ring", "rectangle", "castle.ring"]));
    const inBuild = (line: string, explicit = false) =>
      labels(`  draw "ring" { block: S }\n\nbuild:\n  ${line}`, "", explicit);
    expect(inBuild('insert "circle" { params: { ')).toEqual(["size"]);
    expect(inBuild('insert "circle" { ', true)).toEqual(expect.arrayContaining(["plane", "fill"]));
    expect(inBuild('insert "stone" { ', true)).not.toContain("fill");
  });
});

describe("shapes that go wrong", () => {
  const CIRCLE = `slice "circle":
  | stone |

shape "a" { plane: xz }:
  draw "circle" { params: { size: 5 }, block: stone }

build:
  insert "a"
`;

  it("reports one that is far too large, instead of making it", () => {
    for (const at of [5000, 1_000_000])
      expect(
        messages(
          shape(
            'draw "circle" { block: stone }',
            `draw "circle" { at: [${at}, ${at}], block: stone }`,
          ),
        ),
      ).toEqual(["Line 4: a shape can be 1000 blocks wide and high at most."]);
  });

  /** Shapes that each draw the one before ten times. With `width`, every time is another. */
  const chain = (levels: number, params = "") => {
    let text = `shape "s0":\n  params:\n    n = 1\n  draw "rectangle" { params: { size: 1 } }\n\n`;
    for (let i = 1; i <= levels; i++) {
      const draw = (_: unknown, j: number) =>
        `  draw "s${i - 1}"${params && ` { params: { n: ${params.replace("j", String(j))} } }`}\n`;
      text += `shape "s${i}":\n  params:\n    n = 1\n${Array.from({ length: 10 }, draw).join("")}\n`;
    }
    return `${text}shape "out" { plane: xz }:\n  draw "s${levels}" { block: stone }\n\nbuild:\n  insert "out"\n`;
  };

  it("draws the same shape many times, and says so when there are too many", () => {
    expect(messages(chain(8))).toEqual([]);
    expect(messages(chain(5, "n * 10 + j"))).toEqual([
      "Line 16: there are more than 20000 inserts and shapes in all.",
    ]);
  });

  it("does not take a slice with the name of a ready-made shape for that shape", () => {
    expect(messages(CIRCLE)).toEqual([]);
    const { references, mentions } = readNames(parse(CIRCLE));
    const at = CIRCLE.indexOf('draw "circle') + 6;
    expect(references.some(({ start }) => start === at)).toBe(false);
    expect(mentions.find(({ start }) => start === at)?.kind).toBe("shape");
    const { definition } = references.find(({ start }) => start === 7)!;
    expect(renameDefinition(parse(CIRCLE), definition, "slab", isBlock)).toEqual({
      changes: [{ start: 7, end: 13, text: "slab" }],
    });
  });

  it("shows an outline without a name as a sample too", () => {
    const text = 'shape:\n  draw "rectangle" { params: { size: 2 } }\n';
    expect(compose(text).cells.filter(({ cell }) => cell.sample)).toHaveLength(4);
  });

  it("says what is wrong with a block", () => {
    const wrong = (block: string) => messages(shape(`draw "circle" { block: ${block} }`));
    expect(wrong('"ston"')).toEqual(['Line 3 "ston": "ston" is not a block.']);
    expect(wrong('"."')).toEqual(['Line 3 ".": write air for no block.']);
    const legend = "legend:\n  S = stone\n\n";
    const symbol = '"S" is a symbol of the legend, which is written without quotes.';
    expect(messages(legend + shape('draw "circle" { block: "S" }'))).toEqual([`Line 6: ${symbol}`]);
    expect(messages(`${legend}build:\n  insert "S"\n`)).toEqual([`Line 5: ${symbol}`]);
  });

  it("reads interactive where the shape is, not where it is placed", () => {
    const { cells, errors } = compose(`params:
  solid = true

shape "pane" { plane: xz, interactive: solid }:
  draw "rectangle" { block: glass }

subcomponent "window":
  params:
    solid = false
  insert "pane"

build:
  insert "window"
`);
    expect(errors).toEqual([]);
    expect(cells[0]!.cell.interactive).toBe(true);
  });

  it("needs something to draw, whatever its params are called", () => {
    expect(messages('shape "a":\n  params:\n    draw = 5\n')).toContain(
      'Line 1: shape draws nothing. Add a line such as draw "circle".',
    );
  });

  it("still reports a mistake in a shape that is drawn twice, without a build", () => {
    const twice = `shape "bad":
  params:
    w = 5
  draw "circle" { params: { size: w } }

shape "a":
  draw "bad" { params: { w: 9999 } }
  draw "bad" { params: { w: 9999 } }
`;
    expect(messages(twice)).toHaveLength(1);
  });

  it("reads interactive with the names from outside the shape", () => {
    const { cells, errors } = compose(`params:
  solid = true

shape "pane" { plane: xz, interactive: solid }:
  params:
    solid = false
  draw "rectangle" { block: glass }

build:
  insert "pane"
`);
    expect(errors).toEqual([]);
    expect(cells[0]!.cell.interactive).toBe(true);
  });

  it("finds a shape behind a slice with the same name", () => {
    const text = `shape "circle":
  params:
    r = 5
  draw "rectangle" { params: { size: r } }

subcomponent "box":
  slice "circle":
    | stone |
  shape { plane: xz }:
    draw "circle" { params: { r: 3 }, block: stone }

build:
  insert "box"
`;
    expect(messages(text)).toEqual([]);
    const { references } = readNames(parse(text));
    const at = (word: string) => references.find(({ start }) => start === text.indexOf(word) + 6);
    expect(at('draw "circle')?.definition.start).toBe(7);
  });
});
