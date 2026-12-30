import { describe, expect, it } from "vite-plus/test";
import { allItemIds } from "../minecraft/items";
import {
  allBlockIds,
  blockstateProperties,
  blockstateSchema,
  isBlock,
} from "../minecraft/resources";
import { getCompletions, getSliceCellAutocomplete, type CompletionContext } from "./completions";
import { OPTIONS } from "./options";
import { parseDocument } from "./parser";

function completeAt(sourceWithCaret: string, explicit = false) {
  const offset = sourceWithCaret.indexOf("<caret>");
  expect(offset).toBeGreaterThanOrEqual(0);
  const source = sourceWithCaret.replace("<caret>", "");
  const doc = parseDocument(source, { isBlock });
  const ctx: CompletionContext = {
    doc,
    blockIds: allBlockIds,
    itemIds: allItemIds,
    blockProps: blockstateProperties,
    libraryEntries: () => [
      { path: "components/etho-hopper-clock", name: "Hopper clock (Etho)", tier: "component" },
      { path: "components/item-sorter", name: "ImpulseSV item sorter", tier: "component" },
    ],
    libraryLabels: (name) =>
      ({ tags: ["timing", "minecart"], category: ["clocks"], author: ["Etho"], layout: [] })[name],
    resolveLibraryParams: (p) => (p === "components/etho-hopper-clock" ? ["delay-ticks"] : []),
    resolveLibraryParts: (p) =>
      p === "components/fan"
        ? [
            { name: "inner-loop", kind: "subcomponent", params: ["middle"] },
            { name: "wall", kind: "slice", params: [] },
          ]
        : [],
    explicit,
  };
  return getCompletions(source, offset, ctx);
}

describe("getCompletions", () => {
  it("offers a label for what is placed, and only the options that a definition has", () => {
    const labels = (source: string) => completeAt(source)?.items.map(({ label }) => label) ?? [];
    expect(labels('build:\n  insert "glass" a<caret>')).toEqual(["as"]);
    expect(labels("build:\n  slice a<caret>")).toEqual(["as"]);
    expect(labels("build:\n  slice { plane: xz }:\n    a<caret>")).toEqual(["as"]);
    expect(labels('slice "a" { l<caret> }:')).toEqual(["locked", "plane", "stack"]);
    expect(labels('slice "a" { rep<caret> }:')).toEqual([]);
    expect(labels('slice "a" { st<caret> }:')).toEqual(["stack"]);
    expect(labels('shape "a" { st<caret> }:')).toEqual([]);
    expect(labels('slice "a" { plane: xz, stack: <caret> }:')).toEqual(["y", "-y"]);
    expect(labels('build:\n  slice as "a" { ro<caret> }:')[0]).toBe("rotate");
  });

  it("only suggests options that exist", () => {
    for (const [of, header] of [
      ["slice", 'build:\n  slice as "a" { '],
      ["build", "build { "],
      ["insert", 'build:\n  insert "stone" { '],
      ["param", "params:\n  a = 1 { "],
      ["draw", 'shape "a" { plane: xz }:\n  draw "circle" { '],
      ["punch", 'shape "a" { plane: xz }:\n  punch "circle" { '],
    ] as const) {
      const items = completeAt(`${header}<caret> }`, true)?.items ?? [];
      const keys = items.filter(({ kind }) => kind === "property").map(({ label }) => label);
      expect(keys.length).toBeGreaterThan(2);
      expect(OPTIONS[of]).toEqual(expect.arrayContaining(keys));
    }
  });

  it("completes Minecraft block IDs in legend: (both redstone_wire and redstone_dust alias)", () => {
    const res = completeAt("legend:\n  Ob = obser<caret>");
    expect(res?.items.some((i) => i.label === "observer")).toBe(true);
    const wire = completeAt("legend:\n  R = redstone_w<caret>");
    expect(wire?.items.some((i) => i.label === "redstone_wire")).toBe(true);
    const dust = completeAt("legend:\n  R = redstone_d<caret>");
    expect(dust?.items.some((i) => i.label === "redstone_dust")).toBe(true);
  });

  it("completes tags and attributes from the library, except tags already there", () => {
    const labels = (text: string) => completeAt(text)?.items.map((i) => i.label);
    expect(labels("tags: ti<caret>")).toContain("timing");
    expect(labels("tags: Timing, <caret>")).toEqual(["minecart"]);
    expect(labels("tags: timing, mine<caret>")).toEqual(["minecart"]);
    expect(labels("category: <caret>")).toEqual(["clocks"]);
    expect(labels("author: e<caret>")).toEqual(["Etho"]);
    expect(labels("layout: <caret>")).toEqual(["vertical", "horizontal", "3d"]);
  });

  it("completes library paths inside imports:", () => {
    const res = completeAt('imports:\n  clock = "components/etho<caret>"');
    expect(res?.items.map((i) => i.label)).toContain("components/etho-hopper-clock");
  });

  it("completes legend symbols, directions, and raw blockstates in slice pipe cells", () => {
    const base = "legend:\n  Rp = repeater\n  Cb = waxed_copper_bulb\nslice { plane: xy }:\n";
    const sym = completeAt(`${base}  | R<caret> |`);
    expect(sym?.items.some((i) => i.label === "Rp")).toBe(true);

    const dir = completeAt(`${base}  | Rp:<caret> |`);
    expect(dir?.items.some((i) => i.label === "e2")).toBe(true);

    const locked = completeAt(`${base}  | Rp:e=<caret> |`);
    expect(locked?.items.some((i) => i.label === "e=")).toBe(true);

    const propKey = completeAt(`${base}  | Cb[li<caret>] |`);
    expect(propKey?.items.some((i) => i.label === "lit")).toBe(true);

    const propVal = completeAt(`${base}  | Cb[lit=t<caret>] |`);
    expect(propVal?.items.some((i) => i.label === "true")).toBe(true);
  });

  it("completes option keys, enum values, and child component params in build:", () => {
    const base = 'imports:\n  clock = "components/etho-hopper-clock"\nbuild:\n';
    const keyRes = completeAt(`${base}  insert clock { rot<caret> }`);
    expect(keyRes?.items.some((i) => i.label === "rotate")).toBe(true);

    const valRes = completeAt(`${base}  insert clock { rotate: 90<caret> }`);
    expect(valRes?.items.some((i) => i.label === "90cw")).toBe(true);

    const paramRes = completeAt(`${base}  insert clock { params: { del<caret> } }`);
    expect(paramRes?.items.some((i) => i.label === "delay-ticks")).toBe(true);
  });

  it("completes pipe functions after >> and item IDs in notes:", () => {
    const pipeRes = completeAt("params:\n  x = 10\nderived:\n  y = x >> cl<caret>");
    expect(pipeRes?.items.some((i) => i.label === "clamp")).toBe(true);

    const itemRes = completeAt('notes:\n  1 = { inventory: [stack("cobble<caret>"');
    expect(itemRes?.items.some((i) => i.label === "cobblestone")).toBe(true);

    const inNote = (text: string) =>
      completeAt(`notes:\n  1 = { inventory: [] >> add(${text}<caret>, 2) }`);
    expect(inNote("ite")?.items[0]).toMatchObject({ label: "item", insertText: "item``" });
    expect(inNote("id`hay_b")?.items[0]).toMatchObject({
      insertText: "hay_block`",
      detail: "Hay Bale",
    });
    expect(inNote("id`splash_potion[inf")?.items[0]?.label).toBe("infested");
    expect(inNote("item`splash potion of inf")?.items[0]).toMatchObject({
      insertText: "Splash Potion of Infestation`",
      picture: "splash_potion[potion_contents=infested]",
    });
    expect(inNote("item`Music Disc")).toBeNull();

    for (const typed of ["", "inf", "potion_contents=", "potion_contents=inf"]) {
      const potions = completeAt(`notes:\n  1 = { inventory: ["splash_potion[${typed}<caret>"`);
      const infested = potions?.items.find((i) => i.label === "infested");
      expect(infested?.insertText).toBe("potion_contents=infested]");
      expect(infested?.detail).toBe("Splash Potion of Infestation");
    }
  });

  it("returns grouped blockstate properties immediately when typing an exact slice symbol", () => {
    const srcWithCaret = `legend:
  C = comparator
  Cb = waxed_copper_bulb
build:
  slice { plane: xz }:
    | C<caret> |`;
    const offset = srcWithCaret.indexOf("<caret>");
    const source = srcWithCaret.replace("<caret>", "");
    const doc = parseDocument(source, { isBlock });
    const res = getSliceCellAutocomplete(source, offset, {
      doc,
      blockIds: allBlockIds,
      itemIds: allItemIds,
      blockProps: blockstateProperties,
      blockSchema: blockstateSchema,
      libraryEntries: () => [],
    });
    // Both matching symbols (C, Cb) AND comparator's grouped properties appear together!
    expect(res?.active.symbols.map((s) => s.symbol)).toEqual(["C", "Cb"]);
    expect(res?.active.block?.blockId).toBe("comparator");
    expect(res?.active.block?.groups.primary.map((p) => p.name)).toEqual([
      "facing",
      "mode",
      "powered",
    ]);
    expect(res?.active.block?.groups.more).toEqual([]);
    expect(res?.companion).toBeUndefined();
  });

  it("omits +rider when absent, and exposes companion Tab segment when +rider is present", () => {
    const base = `legend:
    Cm = comparator
    Pr = powered_rail
    If = item_frame
    Mc = hopper_minecart
build:
  slice { plane: xy }:
`;
    const runSlice = (lineWithCaret: string) => {
      const full = `${base}${lineWithCaret}`;
      const offset = full.indexOf("<caret>");
      const src = full.replace("<caret>", "");
      const doc = parseDocument(src, { isBlock });
      return getSliceCellAutocomplete(src, offset, {
        doc,
        blockIds: allBlockIds,
        itemIds: allItemIds,
        blockProps: blockstateProperties,
        blockSchema: blockstateSchema,
        libraryEntries: () => [],
      });
    };

    // On `Cm:w` (no `+`), no companion rider is shown
    const onCm = runSlice("    | Cm:w<caret> |");
    expect(onCm?.active.block?.blockId).toBe("comparator");
    expect(onCm?.companion).toBeUndefined();

    // On `Cm:w+If:e` with caret on base (`Cm:w`), companion is the `+If` rider (accessible via Tab)
    const onBaseWithRider = runSlice("    | Cm:w<caret>+If:e |");
    expect(onBaseWithRider?.active.isRider).toBe(false);
    expect(onBaseWithRider?.active.block?.blockId).toBe("comparator");
    expect(onBaseWithRider?.companion?.isRider).toBe(true);
    expect(onBaseWithRider?.companion?.block?.blockId).toBe("item_frame");

    // After `Cm:w+`, active is rider listing only `If`, companion is `Cm`
    const afterPlus = runSlice("    | Cm:w+<caret> |");
    expect(afterPlus?.active.isRider).toBe(true);
    expect(afterPlus?.active.symbols.map((s) => s.symbol)).toEqual(["If"]);
    expect(afterPlus?.companion?.block?.blockId).toBe("comparator");

    // On `Cm:w+If:e` with caret on rider, active is `item_frame` and companion is `comparator`
    const onFrame = runSlice("    | Cm:w+If:e<caret> |");
    expect(onFrame?.active.isRider).toBe(true);
    expect(onFrame?.active.rawToken).toBe("If:e");
    expect(onFrame?.active.block?.blockId).toBe("item_frame");
    expect(onFrame?.active.block?.groups.primary[0]?.values.map((v) => v.label)).toEqual([
      "n",
      "e",
      "s",
      "w",
      "u",
      "d",
    ]);
    expect(onFrame?.companion?.block?.blockId).toBe("comparator");

    // On `Cm:w+If:e=dia`, grouped popover yields null so flat item-ID autocomplete kicks in
    expect(runSlice("    | Cm:w+If:e=dia<caret> |")).toBeNull();
    const itemRes = completeAt(`${base}    | Cm:w+If:e=dia<caret> |`);
    expect(itemRes?.items.some((i) => i.label === "diamond")).toBe(true);
  });

  it("completes scoped subcomponent params, legend vars/blocks, scope qualifiers, and even/odd", () => {
    const docSrc = `params:
  slices = 4

subcomponent "panel":
  params:
    sticky-block = slime_block

  legend:
    Sk = sticky-block

  slice { plane: xy }:
    | Sk |

build:
  insert "panel" { repeat: { z: slices }, params: { sticky-block: repeat-index >> even ? slime_block : honey_block } }
`;
    expect(
      completeAt('subcomponent "panel":\n  params:\n    sticky-block = slime_<caret>')?.items.some(
        (i) => i.label === "slime_block",
      ),
    ).toBe(true);
    expect(
      completeAt(
        'subcomponent "panel":\n  params:\n    sticky-block = slime_block\n  legend:\n    Sk = stic<caret>',
      )?.items.some((i) => i.label === "sticky-block"),
    ).toBe(true);
    expect(
      completeAt(
        'subcomponent "panel":\n  params:\n    sticky-block = slime_block\n  legend:\n    Sk = inner.stic<caret>',
      )?.items.some((i) => i.label === "sticky-block"),
    ).toBe(true);
    expect(
      completeAt(
        'subcomponent "panel":\n  params:\n    sticky-block = slime_block\nbuild:\n  insert "panel" { params: { stic<caret> } }',
      )?.items.some((i) => i.label === "sticky-block"),
    ).toBe(true);
    expect(
      completeAt(`${docSrc.replace("even ?", "ev<caret> ?")}`)?.items.some(
        (i) => i.label === "even",
      ),
    ).toBe(true);
    expect(
      completeAt(
        'subcomponent "panel":\n  params:\n    sticky-block = slime_block\n  legend:\n    Sk = sticky-block\n  slice { plane: xy }:\n    | S<caret> |',
      )?.items.some((i) => i.label === "Sk"),
    ).toBe(true);
  });

  it("completes the parts of an import", () => {
    const head = 'imports:\n  fan = "components/fan"\nbuild:\n  insert ';
    const labels = (text: string) => completeAt(head + text)?.items.map((i) => i.label);
    expect(labels('"fan.<caret>"')).toEqual(["fan.inner-loop", "fan.wall"]);
    expect(labels('"inner<caret>"')).toEqual(["fan.inner-loop"]);
    expect(labels('"fan.inner-loop" { params: { <caret> } }')).toEqual(["middle"]);
    // Without quotes they are added, as a part needs them.
    expect(completeAt(`${head}fan.in<caret>`)?.items[0]?.insertText).toBe('"fan.inner-loop"');
  });

  it("puts a name that is complete before longer ones", () => {
    const first = (line: string) => completeAt(`legend:\n  X = ${line}<caret>`)?.items[0]?.label;
    for (const name of ["stone", "lever", "repeater", "glass", "piston"])
      expect(first(name)).toBe(name);
  });

  it("offers the states of a block that is inserted by name", () => {
    const at = (line: string) => {
      const full = `subcomponent "a":\n  insert ${line}`;
      const source = full.replace("<caret>", "");
      return getSliceCellAutocomplete(source, full.indexOf("<caret>"), {
        doc: parseDocument(source, { isBlock }),
        blockIds: allBlockIds,
        itemIds: allItemIds,
        blockProps: blockstateProperties,
        blockSchema: blockstateSchema,
        libraryEntries: () => [],
      })?.active;
    };
    const stairs = at('"oak_stairs:s<caret>u" { at: [1, 0, 0] }');
    expect(stairs?.rawToken).toBe("oak_stairs:su");
    expect(stairs?.block?.activeValues).toMatchObject({ facing: "south", half: "top" });
    expect(at('"oak_stairs:<caret>')?.block?.blockId).toBe("oak_stairs");
    expect(at('"minecraft:oak_stairs[<caret>]"')?.rawToken).toBe("oak_stairs[]");
    // Not on the rest of the line, nor for something that is no block.
    expect(at('"oak_stairs:su" { <caret>at: [1, 0, 0] }')).toBeUndefined();
    expect(at('"no_block:<caret>"')).toBeUndefined();

    const labels = (line: string) =>
      completeAt(`build:\n  insert ${line}`)?.items.map((i) => i.label);
    expect(labels('"oak_stairs:<caret>"')).toContain("su");
    expect(labels('"hopper:d<caret>"')?.slice(0, 2)).toEqual(["d", "d-"]);
    expect(labels('"oak_stairs[shape=str<caret>"')).toEqual(["straight"]);
    expect(labels('"item_frame:e=diamond_sw<caret>"')).toEqual(["diamond_sword"]);
    expect(labels('"item_frame:e=potion[infes<caret>"')).toEqual(["infested"]);
  });
});
