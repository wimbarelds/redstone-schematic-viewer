import { resolveBlocks } from "../minecraft/blocks";
import { blockstateProperties } from "../minecraft/resources";
import { describe, expect, it } from "vite-plus/test";
import { groupBuildItemsIntoSubcomponent } from "./ast-edit";
import { composeDocument, type ComposedScene } from "./compose";
import { formatDocument, reorderDocumentSections } from "./format";
import { parseDocument } from "./parser";

const run = (src: string) =>
  composeDocument(parseDocument(src), { statesOf: blockstateProperties });
const blocks = (scene: ComposedScene) =>
  scene.cells
    .map((c) => `${c.cell.id}@${c.pos.map((v, i) => v + scene.origin[i]).join(",")}`)
    .sort();
const group = (src: string, indices: number[]) =>
  groupBuildItemsIntoSubcomponent(src, parseDocument(src), indices)!.text;

describe("composer regressions", () => {
  it("keeps one instance per build item, even for one that places nothing", () => {
    const scene = run(`build:
  insert "stone" { at: [0, 0, 0], repeat: { x: 0 } }
  insert "glass" { at: [2, 0, 0] }
`);
    expect(scene.instances.map((i) => [i.target, i.copyCount])).toEqual([
      ["stone", 0],
      ["glass", 1],
    ]);
  });

  it("leaves blocks where they are when grouping, also with a repeat going backwards", () => {
    const src = `build:
  insert "stone" { at: [0, 0, 3], repeat: { -z: 4 } }
  insert "glass" { at: [2, 0, 3] }
  insert "dirt" { at: [5, 0, 0] }
`;
    const out = group(src, [0, 1]);
    expect(run(out).errors).toEqual([]);
    expect(blocks(run(out))).toEqual(blocks(run(src)));
  });

  it("refuses to group formula positions and stacked builds", () => {
    const formula = `params:
  h = 5
build:
  insert "stone" { at: [3, h, 0] }
  insert "glass" { at: [4, h, 0] }
`;
    expect(() => group(formula, [0, 1])).toThrow("formula");
    const stacked = `build { stack: x }:
  insert "stone"
  insert "glass"
  insert "dirt"
`;
    expect(() => group(stacked, [1, 2])).toThrow("stacked");
  });

  it("reports too many blocks from nested repeats instead of crashing", () => {
    const scene = run(`subcomponent "a":
  insert "stone" { repeat: { x: 64, z: 64 } }
build:
  insert "a" { repeat: { y: 64 } }
`);
    expect(scene.errors[0]?.message).toContain("over the limit");
  });

  it("turns raw block states with the block", () => {
    const scene = run(`legend:
  L = oak_log
  F = oak_fence
slice "a" { plane: xy }:
  | L[axis=x] | F[north=true] |
build:
  insert "a" { rotate: 90cw }
`);
    expect(scene.cells.map((c) => c.cell.rawProps)).toEqual([{ axis: "z" }, { east: "true" }]);
  });

  it("turns raw crafter orientations and rail shapes", () => {
    const scene = run(`legend:
  C = crafter
  R = rail
slice "a" { plane: xy }:
  | C:n[orientation=east_up] | C:n[orientation=up_north] | R:n[shape=north_east] | R:n[shape=ascending_west] | R:n[shape=north_south] |
build:
  insert "a" { rotate: 90cw }
`);
    expect(scene.errors).toEqual([]);
    expect(scene.cells.map((c) => c.cell.rawProps)).toEqual([
      { orientation: "south_up" },
      { orientation: "up_east" },
      { shape: "south_east" },
      { shape: "ascending_north" },
      { shape: "east_west" },
    ]);
  });

  it("reads a note with the parameters of the part it is in", () => {
    const scene = run(`derived:
  items = ["gravel", "quartz", "quartz"]
legend:
  H = hopper
subcomponent "filter":
  params:
    item = gravel
  legend:
    If = item_frame
  slice { plane: xy }:
    | If:u={item} |
    | H:n 1       |
build:
  insert "filter" { repeat: { x: 3 }, params: { item: items[repeat-index] } }
  insert "stone" { at: [5, 0, 0] }
notes:
  1 = { inventory: [item + ":41", "stick"] } Filter
  2 = { inventory: ["stick"] } Not used
`);
    expect(scene.errors).toEqual([]);
    const first = [...scene.notes].map(([n, note]) => [
      n,
      (note.inventory![0] as { id: string }).id,
    ]);
    expect(first).toEqual([
      [1, "gravel"],
      [3, "quartz"],
    ]);
    const hoppers = scene.cells.filter((c) => c.cell.id === "hopper");
    expect(hoppers.map((c) => [c.cell.notes, c.primarySlice])).toEqual([
      [[1], true],
      [[3], false],
      [[3], true],
    ]);
  });

  it("keeps the note numbers that the document gives", () => {
    const scene = run(`legend:
  S = stone
slice "a" { plane: xy }:
  | S 5 | S 2 |
build:
  insert "a"
notes:
  2 = two
  5 = five
`);
    expect([...scene.notes.keys()].sort((a, b) => a - b)).toEqual([2, 5]);
  });
});

describe("state shorthand", () => {
  it("turns any block that has a facing, and leaves others alone", () => {
    const scene = run(`legend:
  Sk = skeleton_wall_skull
  St = oak_stairs
  S  = stone
build:
  slice { plane: xy }:
    | Sk:w | St:n | S |
`);
    expect(scene.errors).toEqual([]);
    const states = resolveBlocks(scene.cells, scene.size).blocks.map((b) => b.properties);
    expect(states).toEqual([{ facing: "west" }, { facing: "north" }, {}]);
  });

  it("joins stairs in a corner like in the game", () => {
    const scene = run(`legend:
  St = oak_stairs
build:
  slice { plane: xz }:
    | St:n | St:n | St:n[shape=straight] |
    | St:w | .    | St:e |
    | St:w | St:s | St:s |

    | St:su | St:su | St:wu |
    | St:eu | .     | St:wu |
    | St:eu | St:nu | St:nu |
`);
    expect(scene.errors).toEqual([]);
    const joined = resolveBlocks(scene.cells, scene.size)
      .blocks.filter(({ properties }) => (properties.shape ?? "straight") !== "straight")
      .map(({ pos, properties: { facing, half, shape } }) => [pos.join(), facing, half, shape]);
    expect(joined).toHaveLength(7);
    expect(joined).toEqual(
      expect.arrayContaining([
        ["0,0,0", "south", "top", "outer_left"],
        ["2,0,0", "west", "top", "outer_left"],
        ["2,0,2", "north", "top", "outer_left"],
        ["0,0,2", "east", "top", "outer_left"],
        ["0,1,0", "north", undefined, "inner_left"],
        ["2,1,2", "south", undefined, "inner_left"],
        ["0,1,2", "west", undefined, "inner_left"],
      ]),
    );
  });

  it("reads water, dripstone, bubbles and a lit lamp", () => {
    const scene = run(`legend:
  Sl = stone_slab
  Pr = powered_rail
  Pd = pointed_dripstone
  Bc = bubble_column
  L  = redstone_lamp
build:
  slice { plane: xz }:
    | Sl:~ | Pr:n*~ | Pd:d | Bc:u | L:* |
`);
    expect(scene.errors).toEqual([]);
    const states = resolveBlocks(scene.cells, scene.size).blocks.map((b) => b.properties);
    expect(states).toEqual([
      { type: "bottom", waterlogged: "true" },
      { shape: "north_south", powered: "true", waterlogged: "true" },
      { vertical_direction: "down" },
      { drag: "false" },
      { lit: "true" },
    ]);
    const stone = run("legend:\n  S = stone\nbuild:\n  slice:\n    | S:~ |\n");
    expect(stone.errors.map((e) => e.message).join()).toContain("stone cannot be waterlogged");
  });

  it("reads a pressed button of any kind", () => {
    const scene = run(
      "legend:\n  Sb = stone_button\n  Ob = oak_button\nbuild:\n  slice:\n    | Sb:u* | Ob:u* |\n",
    );
    expect(scene.errors).toEqual([]);
    const states = resolveBlocks(scene.cells, scene.size).blocks.map((b) => b.properties);
    expect(states[0]).toMatchObject({ face: "floor", powered: "true" });
    expect(states[1]).toEqual(states[0]);
  });

  it("reads a powered comparator and a lit copper bulb", () => {
    const scene = composeDocument(
      parseDocument(`legend:
  C  = comparator
  Cb = waxed_copper_bulb
  N  = note_block
build:
  slice { plane: xy }:
    | C:w* | C:w-* | C:w- | Cb:* | Cb | N:* |
`),
    );
    expect(scene.errors).toEqual([]);
    const states = resolveBlocks(scene.cells, scene.size).blocks.map((b) => b.properties);
    expect(states.map((p) => [p.mode, p.powered, p.lit])).toEqual([
      ["compare", "true", undefined],
      ["subtract", "true", undefined],
      ["subtract", "false", undefined],
      [undefined, undefined, "true"],
      [undefined, undefined, undefined],
      [undefined, "true", undefined],
    ]);
  });

  it("reads a locked and a powered repeater, in cells and in inserts", () => {
    const scene = composeDocument(
      parseDocument(`legend:
  Rp = repeater
slice "row" { plane: xy }:
  | Rp:w | Rp:w2= | Rp:w* |
build:
  insert "row"
  insert "row" { at: [3, 0, 0], flip: x }
  insert "repeater:e4=*" { at: [6, 0, 0] }
`),
    );
    expect(scene.errors).toEqual([]);
    const states = resolveBlocks(scene.cells, scene.size)
      .blocks.sort((a, b) => a.pos[0] - b.pos[0])
      .map((b) => b.properties);
    // In the game, "facing" of a repeater is the side it reads from.
    expect(states.map((p) => [p.facing, p.delay, p.locked, p.powered])).toEqual([
      ["east", "1", "false", "false"],
      ["east", "2", "true", "false"],
      ["east", "1", "false", "true"],
      ["west", "1", "false", "true"],
      ["west", "2", "true", "false"],
      ["west", "1", "false", "false"],
      ["west", "4", "true", "true"],
    ]);
  });
});

describe("scoped subcomponents & params per repeated copy", () => {
  it("lets a subcomponent declare scoped params, legend, and blank lines between sections", () => {
    const scene = run(`subcomponent "panel":
  params:
    sticky-block = slime_block

  legend:
    Sk = sticky-block

  slice { plane: xy }:
    | Sk |

build:
  insert "panel" {
    repeat: { z: 3 },
    params: { sticky-block: repeat-index >> even ? slime_block : honey_block }
  }
`);
    expect(scene.errors).toEqual([]);
    expect(scene.cells.map((c) => c.cell.id)).toEqual([
      "slime_block",
      "honey_block",
      "slime_block",
    ]);
    expect([...scene.legend.values()].sort()).toEqual(["honey_block", "slime_block"]);
  });

  it("supports derived values and local named slices inside a subcomponent", () => {
    const scene = run(`subcomponent "column":
  params:
    height = 2
    mat = stone

  derived:
    total = height + 1

  legend:
    M = mat

  slice "cap" { plane: xy }:
    | M |

  insert "cap" { repeat: { y: total } }

build:
  insert "column" { params: { height: 2, mat: glass } }
`);
    expect(scene.errors).toEqual([]);
    expect(scene.cells.map((c) => c.cell.id)).toEqual(["glass", "glass", "glass"]);
  });

  it("resolves inner -> outer -> global scopes and explicit inner./outer./global. qualifiers", () => {
    const scene = run(`params:
  glass = white_stained_glass

subcomponent "sample":
  params:
    glass = red_stained_glass

  legend:
    In  = inner.glass
    Out = outer.glass
    Glb = global.glass
    Def = glass

  slice { plane: xy }:
    | In | Out | Glb | Def |

build:
  insert "sample"
`);
    expect(scene.errors).toEqual([]);
    expect(scene.cells.map((c) => c.cell.id)).toEqual([
      "red_stained_glass",
      "white_stained_glass",
      "glass",
      "red_stained_glass",
    ]);
  });
});

describe("subcomponent scopes", () => {
  const isBlock = (id: string) =>
    ["stone", "glass", "dirt", "redstone_wire", "slime_block"].includes(id);
  const compose = (src: string) => composeDocument(parseDocument(src, { isBlock }), { isBlock });
  const messages = (src: string) => compose(src).errors.map((e) => e.message);
  const panel = (params: string) => `subcomponent "p":
  params:
    base = stone
  legend:
    S = base
  slice:
    | S |
build:
  insert "p" { repeat: { z: 3 }, params: { ${params} } }
`;

  it("keeps computed legend entries when formatting", () => {
    for (const rhs of ['"stone"', "global.stone", "true ? stone : dirt", "pick"]) {
      const src = `legend:\n  S = ${rhs}\n`;
      expect(formatDocument(src)).toBe(src);
    }
  });

  it("reports an error that only a later copy has, once", () => {
    expect(messages(panel("base: repeat-index == 0 ? dirt : drit"))).toEqual([
      'Line 9: unknown variable "drit".',
    ]);
  });

  it("reports a parameter that the target does not declare", () => {
    expect(messages(panel("bsae: dirt"))).toEqual([
      'Line 9: "p" has no parameter "bsae" (it has base).',
    ]);
  });

  it("does not show a subcomponent the names of its caller", () => {
    const src = `params:
  m = stone
subcomponent "child":
  legend:
    S = outer.m
  slice:
    | S |
subcomponent "host":
  params:
    m = dirt
  insert "child"
build:
  insert "host"
`;
    expect(compose(src).cells.map((c) => c.cell.id)).toEqual(["stone"]);
    expect(messages(src.replace("outer.m", "inner.m"))).not.toEqual([]);
  });

  it("accepts a block alias inside an expression", () => {
    const scene = compose(`legend:
  S = true ? redstone_dust : stone
build:
  slice:
    | S |
`);
    expect(scene.cells.map((c) => c.cell.id)).toEqual(["redstone_wire"]);
  });
});

describe("section ordering and declare-before-use", () => {
  const isBlock = (id: string) => ["stone", "glass", "dirt"].includes(id);
  const parse = (src: string) => parseDocument(src, { isBlock });
  const runCheck = (src: string) => {
    const doc = parse(src);
    const scene = composeDocument(doc, { isBlock });
    return { doc, scene };
  };

  it("rejects out-of-order top-level and subcomponent sections", () => {
    const { doc, scene } = runCheck(`derived:
  a = 5
params:
  b = 10
legend:
  S = stone
subcomponent "box":
  legend:
    G = glass
  params:
    x = 1
  slice:
    | G |
build:
  insert "box"
`);
    expect(doc.errors).toHaveLength(2);
    expect(doc.errors[0]?.message).toMatch(/"params:" should appear before "derived:"/);
    expect(doc.errors[0]?.fix).toBe("section-order");
    expect(doc.errors[1]?.message).toMatch(/"params:" inside subcomponent "box"/);
    expect(doc.errors[1]?.fix).toBe("section-order");
    expect(scene.errors).toHaveLength(2);
  });

  it("auto-fixes out-of-order top-level and subcomponent sections into canonical order", () => {
    const messy = `# Demo
tier: build

derived:
  a = 5

params:
  b = 10

subcomponent "box":
  legend:
    G = glass
  params:
    x = 1
  insert "cap"
  slice "cap" { plane: xy }:
    | G |

legend:
  S = stone

build:
  insert "box"
`;
    const fixed = reorderDocumentSections(messy);
    const { doc, scene } = runCheck(fixed);
    expect(doc.errors).toEqual([]);
    expect(scene.errors).toEqual([]);
    expect(scene.cells.map((c) => c.cell.id)).toEqual(["glass"]);
  });

  it("reorders sections whose headers carry a comment", () => {
    const fixed = reorderDocumentSections(`legend: # blocks
  S = stone
params:# sizes
  n = 1
subcomponent "p":
  legend: # more
    G = glass
  params: # inputs
    m = 1
  slice:
    | G |
build:
  insert "p"
notes: # none yet
`);
    expect(parse(fixed).errors).toEqual([]);
  });

  it("keeps a standalone comment with the section after it", () => {
    const fixed = reorderDocumentSections(`# Title

legend:
  S = stone

# about params

params:
  n = 1

subcomponent "p":
  legend:
    G = glass

  # about inputs

  params:
    m = 1
  slice:
    | G |
`);
    expect(fixed).toMatch(/^# Title\n\n# about params\n\nparams:/);
    expect(fixed).toMatch(/subcomponent "p":\n {2}# about inputs\n\n {2}params:/);
    expect(parse(fixed).errors).toEqual([]);
    expect(reorderDocumentSections(fixed)).toBe(fixed);
  });

  it("allows interleaving slice and subcomponent definitions when declared before use", () => {
    const { doc, scene } = runCheck(`legend:
  S = stone
  G = glass

slice "base" { plane: xy }:
  | S |

subcomponent "first":
  insert "base"

slice "cap" { plane: xy }:
  | G |

subcomponent "second":
  insert "first"
  insert "cap" { at: [0, 1, 0] }

build:
  insert "second"
`);
    expect(doc.errors).toEqual([]);
    expect(doc.warnings).toEqual([]);
    expect(scene.errors).toEqual([]);
    expect(scene.cells.map((c) => c.cell.id).sort()).toEqual(["glass", "stone"]);
  });

  it("rejects imports: inside a subcomponent", () => {
    const doc = parse(`subcomponent "bad":
  imports:
    c = "components/clock"
  insert "stone"
`);
    expect(
      doc.errors.some((e) => /"imports:" is only allowed at the top level/.test(e.message)),
    ).toBe(true);
  });

  it("errors on use-before-declare for variables, legend symbols, slices, and subcomponents", () => {
    // derived before param it references
    const dBeforeP = runCheck(`derived:
  y = x + 1
params:
  x = 5
build:
  insert "stone"
`);
    expect(
      dBeforeP.scene.errors.some((e) => /"x" is used before it is declared/.test(e.message)),
    ).toBe(true);

    // slice before legend symbol it uses
    const sBeforeL = runCheck(`slice { plane: xy }:
  | S |
legend:
  S = stone
`);
    expect(
      sBeforeL.scene.errors.some((e) => /symbol "S" is used before it is declared/.test(e.message)),
    ).toBe(true);

    // subcomponent inserting another subcomponent defined below
    const subForward = runCheck(`subcomponent "a":
  insert "b"
subcomponent "b":
  insert "stone"
build:
  insert "a"
`);
    expect(
      subForward.scene.errors.some((e) =>
        /subcomponent "b" is used before it is declared/.test(e.message),
      ),
    ).toBe(true);

    // subcomponent inserting local slice defined below
    const localSliceForward = runCheck(`legend:
  S = stone
subcomponent "a":
  insert "cap"
  slice "cap" { plane: xy }:
    | S |
build:
  insert "a"
`);
    expect(
      localSliceForward.scene.errors.some((e) =>
        /slice "cap" is used before it is declared/.test(e.message),
      ),
    ).toBe(true);

    // build before subcomponent it inserts
    const buildForward = runCheck(`build:
  insert "panel"
subcomponent "panel":
  insert "stone"
`);
    expect(
      buildForward.scene.errors.some((e) =>
        /subcomponent "panel" is used before it is declared/.test(e.message),
      ),
    ).toBe(true);
  });
});

describe("names, limits and repeat indexes", () => {
  const isBlock = (id: string) => ["stone", "glass", "dirt", "redstone_wire"].includes(id);
  const compose = (src: string) => composeDocument(parseDocument(src, { isBlock }), { isBlock });
  const messages = (src: string) => compose(src).errors.map((e) => e.message);

  it("rejects a name declared twice in one scope, but not one that shadows", () => {
    expect(
      messages("params:\n  a = 1\nderived:\n  a = 2\nbuild:\n  slice:\n    | stone |\n")[0],
    ).toBe('Line 4: "a" is already declared in this scope (line 2).');
    expect(
      messages(`params:
  a = 1
subcomponent "p":
  params:
    a = 2
  insert "stone"
build:
  insert "p"
`),
    ).toEqual([]);
  });

  it("errors when a variable takes over a block name already used bare earlier in the same scope", () => {
    const scene = compose(`params:
  a = glass
  glass = dirt
legend:
  A = a
  G = glass
build:
  slice:
    | A | G |
`);
    expect(scene.errors.map((e) => e.message)).toEqual([
      'Line 3: "glass" was already used as a block on line 2. Use "global.glass" there or rename this variable.',
    ]);

    // Using `global.glass` explicitly on line 2 avoids the conflict cleanly.
    const clean = compose(`params:
  a = global.glass
  glass = dirt
legend:
  A = a
  G = glass
build:
  slice:
    | A | G |
`);
    expect(clean.errors).toEqual([]);
    expect(clean.cells.map((c) => c.cell.id)).toEqual(["glass", "dirt"]);
  });

  it("fills in a param among the states of a block, and says when that is not a state", () => {
    const hopper = (states: string, value = '"east"') =>
      composeDocument(
        parseDocument(`params:
  output-facing = ${value}
legend:
  H = hopper
build:
  slice { plane: xy }:
    | H[${states}] |
`),
        { statesOf: blockstateProperties },
      );
    const { errors, cells } = hopper("facing={output-facing}");
    expect(errors).toEqual([]);
    expect(cells[0]?.cell.rawProps).toEqual({ facing: "east" });
    const problem = (...args: Parameters<typeof hopper>) =>
      hopper(...args).errors.map((e) => e.message.replace(/^.*": /, ""));
    expect(problem("facing=output-facing")).toEqual([
      "put braces around a name to use its value: [facing={output-facing}].",
    ]);
    expect(problem("facing={output-facing}", '"up"')).toEqual([
      'facing of hopper cannot be "up". It can be down, north, south, west, east.',
    ]);
    expect(problem("direction=east")[0]).toContain('hopper has no state "direction".');
  });

  it("fills in the title of an item for a frame", () => {
    const { errors, cells } = composeDocument(
      parseDocument(`params:
  target = "Gold Ingot"
build:
  insert "item_frame:u=" + target
  insert "item_frame:u=" + item\`Splash Potion of Healing\` { at: [1, 0, 0] }
`),
      { statesOf: blockstateProperties },
    );
    expect(errors).toEqual([]);
    expect(cells.map(({ cell }) => cell.token)).toEqual([
      "item_frame:u=gold_ingot",
      "item_frame:u=splash_potion[potion_contents=healing]",
    ]);
  });

  it("takes only what is in the blocks from the notes of an import, for blocks that are still there", () => {
    const part = parseDocument(`legend:
  H = hopper
  B = oak_boat
build:
  slice { plane: xy }:
    | H:d 1 2 | H:d 3 | B:n 4 | H:d 2 |
notes:
  1 = { inventory: ["stick"] } Input
  2 = Rename the stick
  3 = { inventory: ["bone"] } Output
  4 = { passengers: ["zombie"] } Name it
`);
    const scene = composeDocument(
      parseDocument(`imports:
  part = "part"
build { overlap: replace }:
  insert "part"
  insert "air" { at: [1, 0, 0] }
`),
      { resolveSchematic: (path) => (path === "part" ? part : undefined) },
    );
    expect(scene.errors).toEqual([]);
    expect(
      [...scene.notes.values()].map(({ inventory, passengers, ...rest }) => [
        rest,
        inventory?.length ?? passengers,
      ]),
    ).toEqual([
      [{ text: "" }, 1],
      [{ text: "" }, ["zombie"]],
    ]);
    expect(scene.cells.map(({ cell }) => cell.notes.length)).toEqual([1, 1, 0]);
  });

  it("warns when a param is not one of its options", () => {
    const scene = compose(`subcomponent "p":
  params:
    side = "down" { options: ["down", "east"] }
    n = 1 { options: [1, 2] }
  insert "stone" { repeat: { x: n } }
build:
  insert "p" { params: { side: "up", n: 3 } }
`);
    expect(scene.errors).toEqual([]);
    expect(scene.cells).toHaveLength(1);
    expect(scene.warnings.map((w) => w.message)).toEqual([
      'Line 3: parameter "side" cannot be "up", only "down", "east". It is now "down".',
      'Line 4: parameter "n" cannot be 3, only 1, 2. It is now 1.',
    ]);
  });

  it("warns when a subcomponent parameter is clamped", () => {
    const scene = compose(`subcomponent "p":
  params:
    n = 1 { max: 2 }
  insert "stone" { repeat: { x: n } }
build:
  insert "p" { repeat: { z: 3 }, params: { n: 9 } }
`);
    expect(scene.warnings.map((w) => w.message)).toEqual([
      'Line 3: parameter "n" (9) exceeds max (2); clamped to 2.',
    ]);
  });

  const grid = (value: string) => `legend:
  S = stone
  G = glass
  D = dirt
subcomponent "p":
  params:
    m = stone
  legend:
    M = m
  slice:
    | M |
build:
  insert "p" { repeat: { x: 2, z: 2 }, params: { m: ${value} } }
`;

  it("gives each axis repeat-index-x/y/z on 1-axis and multi-axis repeats (0 on non-repeating axes)", () => {
    const scene = compose(
      grid(
        "repeat-index-x == 0 ? stone : repeat-index-z == 0 ? glass : repeat-index-y == 0 ? dirt : stone",
      ),
    );
    expect(scene.errors).toEqual([]);
    const at = Object.fromEntries(scene.cells.map((c) => [`${c.pos[0]},${c.pos[2]}`, c.cell.id]));
    expect(at).toEqual({ "0,0": "stone", "0,1": "stone", "1,0": "glass", "1,1": "dirt" });

    // Also works on a 1-axis repeat, with non-repeating axes defaulting to 0.
    const singleAxis = compose(`subcomponent "p":
  params:
    m = stone
  legend:
    M = m
  slice:
    | M |
build:
  insert "p" {
    repeat: { z: 2 },
    params: { m: repeat-index-x == 0 && repeat-index-z == 1 ? glass : stone }
  }
`);
    expect(singleAxis.errors).toEqual([]);
    expect(singleAxis.cells.map((c) => c.cell.id)).toEqual(["stone", "glass"]);
  });

  it("has no repeat-index over more than one axis and drops undocumented i", () => {
    expect(messages(grid("repeat-index == 0 ? stone : glass"))).toEqual([
      'Line 13: "repeat-index" is not available when repeating on more than one axis; use repeat-index-x or repeat-index-z.',
    ]);
    const usingI = compose(`subcomponent "p":
  params:
    m = stone
  legend:
    M = m
  slice:
    | M |
build:
  insert "p" { repeat: { z: 2 }, params: { m: i == 0 ? stone : glass } }
`);
    expect(usingI.errors.some((e) => /unknown variable "i"/.test(e.message))).toBe(true);
  });

  it("says where a block modifier belongs, at the text that has it", () => {
    for (const rhs of [
      "stone:e2",
      "stone[lit=true]",
      "stone:e2[locked=true]",
      "stone:e=diamond",
      "stone:w+glass:e",
    ]) {
      const [error] = parseDocument(`legend:\n  S = ${rhs}\n`, { isBlock }).errors;
      expect(error?.message).toMatch(/where you use it/);
      expect([error?.span?.line, error!.span!.end - error!.span!.start]).toEqual([2, rhs.length]);
    }
  });

  it("enforces MAX_BLOCKS even when later repeated copies grow dynamically", () => {
    const scene = compose(`subcomponent "grow":
  params:
    n = 1
  insert "stone" { repeat: { x: n, y: n } }
build:
  insert "grow" {
    repeat: { z: 20 },
    repeat-overlap: replace,
    params: { n: repeat-index == 0 ? 1 : 64 }
  }
`);
    expect(scene.errors.some((e) => /exceeds the limit of 50000 blocks/.test(e.message))).toBe(
      true,
    );
  });

  it("supports redstone_wire canonically and redstone_dust as an alias", () => {
    const src = 'legend:\n  R = redstone_dust\nbuild:\n  insert "redstone_dust"\n';
    expect(formatDocument(src)).toContain("R = redstone_dust");
    expect(messages(src)).toEqual([]);
  });

  it("does not connect walls to signs or carpets", () => {
    const { cells, size } = run(`build:
  insert "polished_tuff_wall" { at: [1, 0, 0] }
  insert "warped_wall_sign:s" { at: [0, 0, 0] }
  insert "brown_carpet" { at: [2, 0, 0] }
`);
    const wall = resolveBlocks(cells, size).blocks.find((b) => b.id === "polished_tuff_wall");
    expect(wall?.properties).toMatchObject({ east: "none", west: "none" });
  });

  it("draws sheep, alone or sharing a cell, and turns them along", () => {
    const { cells, size, errors } = run(`legend:
  To = torch
  Sh = lime_sheep
slice "pen" { plane: xz }:
  | To+Sh:e | Sh:n | Sh |
build:
  insert "pen" { rotate: 90cw }
`);
    expect(errors).toEqual([]);
    const sheep = resolveBlocks(cells, size).blocks.filter((b) => b.id === "lime_sheep");
    expect(sheep.map((b) => b.properties.facing)).toEqual(["south", "east", "south"]);
    const upwards = run(
      "legend:\n  Sh = red_sheep\n  S = stone\nbuild:\n  slice:\n    | S+Sh:u |\n",
    );
    expect(upwards.errors.map((e) => e.message).join()).toContain("a mob can only face n e s w");
  });

  it("stands frogs and golems on the block that shares their cell", () => {
    const { cells, size, errors } = run(`legend:
  Td = iron_trapdoor
  Fr = warm_frog
  Ig = iron_golem
  Ch = chest
  Cg = copper_golem
build:
  slice { plane: xz }:
    | Td+Fr:e | Td:u+Fr | Td:*+Fr | Ig | Ch+Cg |
`);
    expect(errors).toEqual([]);
    const mobs = resolveBlocks(cells, size).blocks.filter((b) => /frog|golem/.test(b.id));
    expect(mobs.map((b) => b.properties.lift)).toEqual(["3", "0", "0", "0", "14"]);
  });

  const mobsIn = (text: string) => {
    const { cells, size, errors } = run(text);
    const places = resolveBlocks(cells, size).blocks.map(({ id, properties: p }) =>
      [id, p.facing, p.lift, p.east, p.south].filter((value) => value !== undefined).join(" "),
    );
    return { places, errors: errors.map((e) => e.message) };
  };

  it("seats the passengers of a boat, which turn along with it", () => {
    const boats = (options: string) =>
      mobsIn(`legend:
  Bo = oak_boat
  Wa = water
subcomponent "boats":
  slice { plane: xz }:
    | Bo:n 1 | Bo:n 2 | Wa+Bo:n 3 |
build:
  insert "boats"${options}
notes:
  1 = { passengers: ["zombie"] }
  2 = { passengers: ["zombie", "zombie"] } Two of them
  3 = { passengers: ["warm_frog", "white_sheep"] }
`);
    const { places, errors } = boats("");
    expect(errors).toEqual([]);
    expect(places).toEqual([
      "oak_boat north 0",
      "zombie north -8.2",
      "oak_boat north 0",
      "zombie north -8.2 0 -3.2",
      "zombie north -8.2 0 9.6",
      "water",
      "oak_boat north 0",
      "warm_frog east 3 0 -6.4",
      "white_sheep west 3 0 6.4",
    ]);
    const turned = boats(" { rotate: 90cw }").places;
    expect(turned).toContain("zombie east -8.2 3.2 0");
    expect(turned).toContain("zombie east -8.2 -9.6 0");
  });

  it("says what is wrong with the passengers of a boat", () => {
    const wrong = (cell: string, note: string) =>
      mobsIn(
        `legend:\n  Bo = oak_boat\n  Zo = zombie\n  S = stone\nbuild:\n  slice:\n    | ${cell} |\nnotes:\n  1 = ${note}\n`,
      ).errors.join();
    const zombies = (count: number) => `{ passengers: [${Array(count).fill('"zombie"').join()}] }`;
    expect(wrong("Bo:n 1", zombies(3))).toContain("a boat has room for 2 passengers");
    expect(wrong("Bo:n 1", '{ passengers: ["iron_golem"] }')).toContain("too wide for a boat");
    expect(wrong("Bo:n 1", '{ passengers: ["stone"] }')).toContain("not a mob");
    expect(wrong("Bo:n 1", '{ passengers: "zombie" }')).toContain("must be a list of mobs");
    expect(wrong("S 1", zombies(1))).toContain("only a boat can have");
    expect(wrong("Bo:n+Zo:n", "x")).toContain('1 = { passengers: ["zombie"] } for Bo 1');
  });

  it("puts armadillos on the campfire that shares their cell", () => {
    const { places } = mobsIn(
      "legend:\n  Cf = campfire\n  Ar = scared_armadillo\nbuild:\n  slice:\n    | Cf+Ar |\n",
    );
    expect(places).toEqual(["campfire", "scared_armadillo south 7"]);
  });

  it("connects panes to glass", () => {
    const { cells, size } = run(`legend:
  Gp = glass_pane
  G = glass
  Sg = lime_stained_glass
build:
  slice { plane: xz }:
    | G | Gp | Sg |
`);
    const pane = resolveBlocks(cells, size).blocks.find((b) => b.id === "glass_pane");
    expect(pane?.properties).toMatchObject({ east: "true", west: "true", north: "false" });
  });

  it("connects dust to a target block", () => {
    const { cells, size } = run(`legend:
  R = redstone_wire
  T = target
build:
  slice { plane: xz }:
    | .  | T |
    | R  | R |
`);
    const dust = resolveBlocks(cells, size).blocks.find((b) => b.pos[0] === 1 && b.pos[2] === 1);
    expect(dust?.properties).toMatchObject({ north: "side", west: "side", east: "none" });
  });

  it("gives dust that connects to nothing the shape of a plus, as in the game", () => {
    const { cells, size } = run(`legend:
  R = redstone_wire
  S = stone
build:
  slice { plane: xy }:
    | R |
    | S |
`);
    const dust = resolveBlocks(cells, size).blocks.find(({ id }) => id === "redstone_wire");
    const sides = { north: "side", east: "side", south: "side", west: "side" };
    expect(dust?.properties).toMatchObject(sides);
  });

  it("stacks the layers of a flat slice down from the top one, and others away from the first", () => {
    const layersOf = (plane: string) => {
      const { cells } = run(`legend:
  A = stone
  B = dirt
  C = glass
build:
  slice { plane: ${plane} }:
    | A |

    | B |

    | C |
`);
      return ["stone", "dirt", "glass"].map((id) => cells.find(({ cell }) => cell.id === id)?.pos);
    };
    const layers = [0, 1, 2];
    expect(layersOf("xz")).toEqual(layers.map((layer) => [0, 2 - layer, 0]));
    expect(layersOf("xy")).toEqual(layers.map((layer) => [0, 0, layer]));
    expect(layersOf("zy")).toEqual(layers.map((layer) => [layer, 0, 0]));
  });

  it("shows the badge of a note in any layer of a slice, once for each note", () => {
    const { cells } = run(`legend:
  S = stone
slice "layers" { plane: xz }:
  | S   | S 2 |

  | S 1 | S 2 |
build:
  insert "layers"
notes:
  1 = Only below
  2 = In both layers
`);
    const badges = cells.filter((c) => c.primarySlice && c.cell.notes.length);
    expect(badges.map((c) => [c.cell.notes, c.pos])).toEqual([
      [[2], [1, 1, 0]],
      [[1], [0, 0, 0]],
    ]);
  });

  it("shows the badge of a note once for a part that is placed several times", () => {
    const { cells } = run(`legend:
  S = stone
subcomponent "unit":
  slice { plane: xy }:
    | S 1 | S 1 |
subcomponent "other":
  slice { plane: xy }:
    | S 1 |
build:
  insert "unit"
  insert "unit" { at: [0, 2, 0] }
  insert "other" { at: [0, 4, 0] }
notes:
  1 = Input
`);
    const badges = cells.filter((c) => c.primarySlice && c.cell.notes.length);
    expect(badges.map((c) => c.pos)).toEqual([
      [0, 2, 0],
      [1, 2, 0],
      [0, 4, 0],
    ]);
  });

  it("takes the level of water and lava after the symbol", () => {
    const legend = `legend:
  Wa = water
  La = lava
build:
  slice { plane: xz }:
`;
    const { cells, size, errors } = run(`${legend}    | Wa | Wa:7 | La:{1 + 2} |\n`);
    expect(errors).toEqual([]);
    const levels = resolveBlocks(cells, size).blocks.map((b) => b.properties.level);
    expect(levels).toEqual([undefined, "7", "3"]);
    for (const wrong of ["Wa:16", "Wa:e", "Wa:3[level=2]"])
      expect(run(`${legend}    | ${wrong} |\n`).errors[0]?.message).toMatch(/level/);
  });

  it("marks the blocks of a slice or an insert that the pointer goes through", () => {
    const { cells, errors } = run(`legend:
  G = glass
slice "wall" { plane: xy, locked: true }:
  | G |
build:
  insert "wall"
  insert "wall" { at: [1, 0, 0], locked: false }
  insert "stone" { at: [2, 0, 0], locked: true, rotate: 90cw }
  insert "stone" { at: [3, 0, 0] }
`);
    expect(errors).toEqual([]);
    expect(cells.map(({ cell }) => cell.locked)).toEqual([true, false, true, undefined]);
    const wrong = run('build:\n  insert "stone" { locked: 3 }\n');
    expect(wrong.errors[0]?.message).toMatch(/locked must be true or false/);
    const old = run('build:\n  insert "stone" { interactive: false }\n');
    expect(old.errors.map(({ message }) => message)).toEqual([
      'Line 2: "interactive: false" is now written as "locked: true".',
    ]);
  });

  it("takes the side that the top of a crafter faces as a second letter", () => {
    const orientations = (row: string, options = "") => {
      const { cells, size, errors } = run(`legend:
  C = crafter
slice "a" { plane: xz }:
  | ${row} |
build:
  insert "a" { at: [0, 0, 0]${options} }
`);
      const found = resolveBlocks(cells, size).blocks.map(
        ({ properties: p }) => p.orientation + (p.triggered === "true" ? "*" : ""),
      );
      return errors[0]?.message ?? found.join(" ");
    };
    expect(orientations("C:un | C:ue | C:us | C:uw")).toBe("up_north up_east up_south up_west");
    expect(orientations("C:dn | C:de | C:ds | C:dw")).toBe(
      "down_north down_east down_south down_west",
    );
    expect(orientations("C:n | C:e | C:s | C:w | C:eu")).toBe(
      "north_up east_up south_up west_up east_up",
    );
    expect(orientations("C:u | C:d | C | C:* | C:ue* | C:w*")).toBe(
      "up_north down_north south_up south_up* up_east* west_up*",
    );
    // Like in game, a crafter turns along as a whole, also if its top is not written down.
    expect(orientations("C:ue*", ", rotate: 90cw")).toBe("up_south*");
    expect(orientations("C:u", ", rotate: 90cw")).toBe("up_east");
    expect(orientations("C:uw", ", rotate: 90cw")).toBe("up_north");
    expect(orientations("C:uw", ", flip: x")).toBe("up_east");
    expect(orientations("C:e*", ", rotate: 90cw")).toBe("south_up*");
    expect(orientations("C:uu")).toMatch(/at its n, e, s or w side/);
    expect(orientations("C:en")).toMatch(/always up/);
  });

  it("places copies that end up in the same spot the same way, whether or not it can skip some", () => {
    const diagonal = `repeat: [
      { count: 3, step: [1, 0, 0] }, { count: 5, step: [1, 0, 1] }, { count: 5, step: [1, 0, -1] }
    ]`;
    const src = (overlap: string, params: string) => `subcomponent "pair" { overlap: replace }:
  params:
    block = stone

  insert block
  insert "glass 1" { at: [1, 0, 0] }

subcomponent "all" { ${overlap} }:
  insert "dirt" { at: [0, 0, 0], repeat: { x: 14 } }
  insert "pair" { at: [0, 0, 4], ${diagonal}${params} }
  insert "dirt" { at: [3, 0, 3], repeat: { x: 3, z: 3 } }

build:
  insert "all"

notes:
  1: "Glass"
`;
    for (const overlap of ["overlap: replace", "overlap: replace, overlap-mode: non-air"]) {
      const some = run(src(overlap, ""));
      // With parameters, every copy is placed.
      const every = run(src(overlap, ", params: { block: stone }"));
      expect(some.errors).toEqual([]);
      const places = ({ cells }: ComposedScene) =>
        cells.map(({ pos, cell, primarySlice }) => [pos.join(), cell.id, cell.notes, primarySlice]);
      expect(places(some)).toEqual(places(every));
      expect(some.cells.length).toBeGreaterThan(60);
    }
  });

  it("takes everything out of the box of what replaces it, however large either is", () => {
    const src = (at: string, repeat: string) => `slice "corner" { plane: xz }:
  | stone | .     |
  | .     | glass |

build { overlap: replace }:
  insert "dirt" { repeat: { x: 6, z: 6 } }
  insert "corner" { at: ${at}${repeat} }
`;
    const dirt = (scene: ComposedScene) =>
      scene.cells.filter(({ cell }) => cell.id === "dirt").length;
    expect(dirt(run(src("[1, 0, 1]", "")))).toBe(32);
    expect(dirt(run(src("[0, 0, 0]", ", repeat: { x: 3, z: 3 }")))).toBe(0);
    expect(dirt(run(src("[5, 0, 5]", "")))).toBe(35);
  });

  it("stops at an inventory of lists in lists that double each time", () => {
    const lists = Array.from({ length: 40 }, (_, i) => `  a${i + 1} = [a${i}, a${i}]`).join("\n");
    const src = (inventory: string) => `derived:
  a0 = ["dirt:1"]
${lists}

legend:
  B = barrel

slice "main" { plane: xy }:
  | B 1 |

notes:
  1: { inventory: ${inventory} }
`;
    expect(run(src("a40")).errors.map(({ message }) => message)).toEqual([
      "Line 51: an inventory has too many slots.",
    ]);
    expect(run(src("a3")).errors).toEqual([]);
    expect(run(src("a3")).notes.get(1)?.inventory).toHaveLength(8);
  });

  it("puts the layers of a slice the other way round with a minus in its stack", () => {
    const layers = (options: string) => {
      const scene = run(`legend:
  A = stone
  B = glass
  C = dirt
build:
  slice { ${options} }:
    | A |

    | B |

    | C |
`);
      expect(scene.errors).toEqual([]);
      return scene.cells.map(({ pos, cell }) => `${cell.id} ${pos.join()}`).sort();
    };
    for (const [plane, axis, inOrder, turned] of [
      [
        "xy",
        "z",
        ["dirt 0,0,2", "glass 0,0,1", "stone 0,0,0"],
        ["dirt 0,0,0", "glass 0,0,1", "stone 0,0,2"],
      ],
      [
        "zy",
        "x",
        ["dirt 2,0,0", "glass 1,0,0", "stone 0,0,0"],
        ["dirt 0,0,0", "glass 1,0,0", "stone 2,0,0"],
      ],
      [
        "xz",
        "y",
        ["dirt 0,0,0", "glass 0,1,0", "stone 0,2,0"],
        ["dirt 0,2,0", "glass 0,1,0", "stone 0,0,0"],
      ],
    ] as const) {
      expect(layers(`plane: ${plane}`)).toEqual(inOrder);
      expect(layers(`plane: ${plane}, stack: ${axis}`)).toEqual(inOrder);
      expect(layers(`plane: ${plane}, stack: -${axis}`)).toEqual(turned);
    }
    const wrong = run(
      "legend:\n  A = stone\nbuild:\n  slice { plane: xz, stack: -z }:\n    | A |\n",
    );
    expect(wrong.errors.map(({ message }) => message)).toEqual([
      "Line 4: the layers of a slice with plane: xz go along y, so its stack is y or -y.",
    ]);
  });
});
