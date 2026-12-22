import { describe, expect, it } from "vite-plus/test";
import { resolveBlocks } from "../blocks";
import type { DocumentNode } from "./ast";
import { composeDocument, type ComposedScene, type PlacedCell } from "./compose";
import type { Value } from "./expr";
import { parseDocument } from "./parser";

const KNOWN_BLOCKS = new Set([
  "smooth_stone",
  "stone",
  "white_stained_glass",
  "glass",
  "redstone_wire",
  "repeater",
  "comparator",
  "redstone_torch",
  "redstone_block",
  "redstone_lamp",
  "hopper",
  "sticky_piston",
  "piston",
  "observer",
  "chest",
  "rail",
  "powered_rail",
  "blue_wool",
  "yellow_wool",
  "oak_trapdoor",
  "composter",
  "copper_bulb",
]);

const KNOWN_ITEMS = new Set(["cobblestone", "diamond", "redstone"]);

function runCompose(
  source: string,
  library: Record<string, string> = {},
  paramOverrides: Record<string, Value> = {},
): ComposedScene {
  const isBlock = (id: string) => KNOWN_BLOCKS.has(id);
  const isItem = (id: string) => KNOWN_ITEMS.has(id);
  const parsedLib = new Map<string, DocumentNode>();
  for (const [path, text] of Object.entries(library)) {
    parsedLib.set(path, parseDocument(text, { isBlock }));
  }
  const doc = parseDocument(source, { isBlock });
  return composeDocument(doc, {
    paramOverrides,
    resolveSchematic: (path) => parsedLib.get(path),
    isBlock,
    isItem,
  });
}

function cellAt(scene: ComposedScene, x: number, y: number, z: number): PlacedCell | undefined {
  return scene.cells.find((c) => c.pos[0] === x && c.pos[1] === y && c.pos[2] === z);
}

describe("v2 3D composer", () => {
  it("composes a simple single-slice schematic without build:", () => {
    const scene = runCompose(`
# Torch clock
tier: component
legend:
  S  = smooth_stone
  Rt = redstone_torch
  R  = redstone_wire

slice { plane: xy }:
  | .    | R    | . |
  | Rt:w | S    | . |
  | .    | Rt:u | . |
`);
    expect(scene.errors).toEqual([]);
    expect(scene.size).toEqual([3, 3, 1]);
    expect(cellAt(scene, 1, 2, 0)?.cell.id).toBe("redstone_wire");
    expect(cellAt(scene, 0, 1, 0)?.cell).toMatchObject({ id: "redstone_torch", dir: "w" });
    expect(cellAt(scene, 1, 0, 0)?.cell).toMatchObject({ id: "redstone_torch", dir: "u" });
  });

  it("supports implicit 1x1x1 block components and multi-axis repeat (dropping ground:)", () => {
    const scene = runCompose(`
# Floor + lamp
params:
  floor-block = "smooth_stone"

build:
  insert floor-block     { at: [0, 0, 0], repeat: { x: 4, z: 3 } }
  insert "repeater:e2"   { at: [1, 1, 1] }
  insert "redstone_lamp" { at: [2, 1, 1] }
`);
    expect(scene.errors).toEqual([]);
    expect(scene.size).toEqual([4, 2, 3]);
    expect(scene.cells).toHaveLength(14);
    expect(cellAt(scene, 3, 0, 2)?.cell.id).toBe("smooth_stone");
    expect(cellAt(scene, 1, 1, 1)?.cell).toMatchObject({ id: "repeater", dir: "e", setting: "2" });
    expect(cellAt(scene, 2, 1, 1)?.cell.id).toBe("redstone_lamp");
  });

  it("supports raw Minecraft blockstate overrides [key=value] in slices, inserts, and rotations", () => {
    const scene = runCompose(`
params:
  lvl = 7

legend:
  Cp = composter
  Cb = copper_bulb
  Rp = repeater

slice "states" { plane: xz }:
  | Cp[level={lvl}] | Cb[lit=true, powered=false] | Rp:e2[locked=true] |

build:
  insert "states" { at: [0, 0, 0] }
  insert "copper_bulb[lit=true, facing=east]" { at: [0, 1, 0], rotate: 90cw }
`);
    expect(scene.errors).toEqual([]);
    const resolved = resolveBlocks(scene.cells, scene.size, true);
    const byPos = (x: number, y: number, z: number) =>
      resolved.blocks.find((b) => b.pos[0] === x && b.pos[1] === y && b.pos[2] === z);

    expect(byPos(0, 0, 0)?.properties).toEqual({ level: "7" });
    expect(byPos(1, 0, 0)?.properties).toEqual({ lit: "true", powered: "false" });
    expect(byPos(2, 0, 0)?.properties).toMatchObject({
      facing: "west",
      delay: "2",
      locked: "true",
    });
    // Raw facing=east rotated 90cw -> south
    expect(byPos(0, 1, 0)?.properties).toEqual({ lit: "true", facing: "south" });
  });

  it("rotates (90cw / 90ccw) and flips (x / z) positions, repeaters, curved rails, and double chests", () => {
    const scene = runCompose(`
legend:
  Rp = repeater
  Rl = rail
  Ch = chest

slice "unit" { plane: xz }:
  | Rp:e2 | Rl:ne |
  | Ch:se | Ch:sw |

build:
  insert "unit" { at: [0, 0, 0], rotate: 90cw }
  insert "unit" { at: [4, 0, 0], flip: x }
`);
    expect(scene.errors).toEqual([]);
    expect(cellAt(scene, 1, 0, 0)?.cell).toMatchObject({ id: "repeater", dir: "s", setting: "2" });
    expect(cellAt(scene, 1, 0, 1)?.cell).toMatchObject({ id: "rail", dir: "s", setting: "e" });
    expect(cellAt(scene, 0, 0, 0)?.cell).toMatchObject({ id: "chest", dir: "w", setting: "s" });
    expect(cellAt(scene, 0, 0, 1)?.cell).toMatchObject({ id: "chest", dir: "w", setting: "n" });

    expect(cellAt(scene, 5, 0, 0)?.cell).toMatchObject({ id: "repeater", dir: "w", setting: "2" });
    expect(cellAt(scene, 4, 0, 0)?.cell).toMatchObject({ id: "rail", dir: "n", setting: "w" });
    expect(cellAt(scene, 5, 0, 1)?.cell).toMatchObject({ id: "chest", dir: "s", setting: "w" });
    expect(cellAt(scene, 4, 0, 1)?.cell).toMatchObject({ id: "chest", dir: "s", setting: "e" });
  });

  it("supports inline AB slices, stacked subcomponents, and inline anonymous slices", () => {
    const scene = runCompose(`
legend:
  B = blue_wool
  Y = yellow_wool
  S = smooth_stone

slice "ab" { plane: xy }:
  | B |

  | Y |

subcomponent "row" { stack: z }:
  insert "ab" { repeat: 2 }
  slice { plane: xy }:
    | S |

build:
  insert "row" { at: [0, 0, 0] }
`);
    expect(scene.errors).toEqual([]);
    expect(scene.size).toEqual([1, 1, 5]);
    expect(cellAt(scene, 0, 0, 0)?.cell.id).toBe("blue_wool");
    expect(cellAt(scene, 0, 0, 1)?.cell.id).toBe("yellow_wool");
    expect(cellAt(scene, 0, 0, 2)?.cell.id).toBe("blue_wool");
    expect(cellAt(scene, 0, 0, 3)?.cell.id).toBe("yellow_wool");
    expect(cellAt(scene, 0, 0, 4)?.cell.id).toBe("smooth_stone");
  });

  it("supports repeat-gap, repeat-step with size-x math, and 45-degree diagonal vector repeats", () => {
    const scene = runCompose(`
legend:
  S = smooth_stone

slice "pair" { plane: xz }:
  | S | S |

build:
  insert "pair" { at: [0, 0, 0], repeat: { x: 3 }, repeat-gap: { x: 1 } }
  insert "pair" { at: [0, 0, 5], repeat: { x: 2 }, repeat-step: { x: size-x + 2 } }
  insert "pair" {
    at: [0, 2, 10],
    repeat: [
      { count: 3, step: [1, 0, 1] },
      { count: 3, step: [1, 0, -1] }
    ],
    repeat-overlap: { overlap: replace, mode: non-air }
  }
`);
    expect(scene.errors).toEqual([]);
    expect(cellAt(scene, 1, 0, 0)?.cell.id).toBe("smooth_stone");
    expect(cellAt(scene, 2, 0, 0)).toBeUndefined();
    expect(cellAt(scene, 3, 0, 0)?.cell.id).toBe("smooth_stone");
    expect(cellAt(scene, 7, 0, 0)?.cell.id).toBe("smooth_stone");

    expect(cellAt(scene, 4, 0, 5)?.cell.id).toBe("smooth_stone");
    expect(cellAt(scene, 3, 0, 5)).toBeUndefined();

    expect(cellAt(scene, 0, 2, 10)?.cell.id).toBe("smooth_stone");
    expect(cellAt(scene, 2, 2, 8)?.cell.id).toBe("smooth_stone");
    expect(cellAt(scene, 2, 2, 12)?.cell.id).toBe("smooth_stone");
    expect(cellAt(scene, 4, 2, 10)?.cell.id).toBe("smooth_stone");
  });

  it("expands negative-axis repeats (-z) directly from the anchor `at:` coordinate", () => {
    const scene = runCompose(`
build:
  insert "glass"        { at: [0, 0, 0] }
  insert "smooth_stone" { at: [0, 0, 5], repeat: { -z: 3 } }
`);
    expect(scene.errors).toEqual([]);
    expect(cellAt(scene, 0, 0, 5)?.cell.id).toBe("smooth_stone");
    expect(cellAt(scene, 0, 0, 4)?.cell.id).toBe("smooth_stone");
    expect(cellAt(scene, 0, 0, 3)?.cell.id).toBe("smooth_stone");
    expect(cellAt(scene, 0, 0, 2)).toBeUndefined();
  });

  it("enforces overlap policies and modes (default bounding-box error, non-air interlock, carve replace, keep)", () => {
    const lShape = `
legend:
  S = smooth_stone
  G = glass

slice "L" { plane: xz }:
  | S | . |
  | S | S |
`;
    const errDefault = runCompose(
      lShape +
        `
build:
  insert "L" { at: [0, 0, 0] }
  insert "glass" { at: [1, 0, 0] }
`,
    );
    expect(errDefault.errors.some((e) => /bounding-box conflict/.test(e.message))).toBe(true);

    const okInterlock = runCompose(
      lShape +
        `
build:
  insert "L" { at: [0, 0, 0] }
  insert "glass" { at: [1, 0, 0], overlap: error, overlap-mode: non-air }
`,
    );
    expect(okInterlock.errors).toEqual([]);
    expect(cellAt(okInterlock, 1, 0, 0)?.cell.id).toBe("glass");

    const errNonAir = runCompose(
      lShape +
        `
build:
  insert "L" { at: [0, 0, 0] }
  insert "glass" { at: [0, 0, 0], overlap: error, overlap-mode: non-air }
`,
    );
    expect(
      errNonAir.errors.some((e) => /overlaps an existing block at \[0, 0, 0\]/.test(e.message)),
    ).toBe(true);

    const carve = runCompose(`
legend:
  S = smooth_stone
slice "air_hole" { plane: xz }:
  | . |
build:
  insert "smooth_stone" { at: [0, 0, 0], repeat: { x: 3 } }
  insert "air_hole" { at: [1, 0, 0], overlap: replace, overlap-mode: bounding-box }
`);
    expect(carve.errors).toEqual([]);
    expect(cellAt(carve, 0, 0, 0)?.cell.id).toBe("smooth_stone");
    expect(cellAt(carve, 1, 0, 0)).toBeUndefined();
    expect(cellAt(carve, 2, 0, 0)?.cell.id).toBe("smooth_stone");

    const keep = runCompose(`
build:
  insert "smooth_stone" { at: [0, 0, 0] }
  insert "glass" { at: [0, 0, 0], repeat: { x: 2 }, overlap: keep, overlap-mode: non-air }
`);
    expect(keep.errors).toEqual([]);
    expect(cellAt(keep, 0, 0, 0)?.cell.id).toBe("smooth_stone");
    expect(cellAt(keep, 1, 0, 0)?.cell.id).toBe("glass");
  });

  it("imports parameterized library schematics, evaluates >> derived values, and propagates inventory notes", () => {
    const ethoClock = `
# Etho hopper clock
variant: flat
tier: component

params:
  delay-ticks = 64 { min: 8, max: 2560, step: 8 }

derived:
  items = delay-ticks / 8
    >> round
    >> clamp(1, 320)

legend:
  H = hopper
  S = smooth_stone

slice { plane: xz }:
  | H:e 1 | H:w |

notes:
  1 = { inventory: [stack("cobblestone", items) >> pad(5)] } Clock delay items
`;

    const parentBuild = `
# Farm using parameterized clock
tier: build

imports:
  clock = "components/etho-hopper-clock/flat"

build:
  insert "smooth_stone" { at: [0, 0, 0], repeat: { x: 4, z: 2 } }
  insert clock { at: [1, 1, 0], params: { delay-ticks: 1040 } }
`;

    const scene = runCompose(parentBuild, {
      "components/etho-hopper-clock/flat": ethoClock,
    });
    expect(scene.errors).toEqual([]);
    expect(scene.instances).toHaveLength(2);
    expect(scene.instances[1].target).toBe("components/etho-hopper-clock/flat");

    const hopper = cellAt(scene, 1, 1, 0);
    expect(hopper?.cell.id).toBe("hopper");
    expect(hopper?.cell.notes).toEqual([1]);
    expect(hopper?.instanceId).toBe(scene.instances[1].id);

    const note = scene.notes.get(1);
    expect(note?.text).toBe("Clock delay items");
    expect(note?.inventory).toEqual([
      { id: "cobblestone", count: 64 },
      { id: "cobblestone", count: 64 },
      { id: "cobblestone", count: 2 },
      null,
      null,
    ]);
  });

  it("supports template interpolation inside slice cells (e.g. variable repeater delay)", () => {
    const scene = runCompose(
      `
# Variable delay repeater
params:
  delay = 10 { min: 1, max: 32 }

derived:
  full = delay / 4 >> floor
  rem  = delay % 4

legend:
  Rp = repeater
  S  = smooth_stone

slice "rep4" { plane: xy }:
  | Rp:e4 |
  | S     |

slice "rep-rem" { plane: xy }:
  | Rp:e{rem} |
  | S         |

build { stack: x }:
  insert "rep4" { repeat: full }
  insert "rep-rem" { repeat: if(rem > 0, 1, 0) }
`,
      {},
      { delay: 11 },
    );
    expect(scene.errors).toEqual([]);
    expect(scene.size).toEqual([3, 2, 1]);
    expect(cellAt(scene, 0, 1, 0)?.cell).toMatchObject({ id: "repeater", setting: "4" });
    expect(cellAt(scene, 1, 1, 0)?.cell).toMatchObject({ id: "repeater", setting: "4" });
    expect(cellAt(scene, 2, 1, 0)?.cell).toMatchObject({ id: "repeater", setting: "3" });
  });
});
