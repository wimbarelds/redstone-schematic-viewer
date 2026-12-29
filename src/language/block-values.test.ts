import { describe, expect, it } from "vite-plus/test";
import { allBlockIds, blockstateProperties, isBlock } from "../minecraft/resources";
import { allItemIds, isItem } from "../minecraft/items";
import { resolveBlocks } from "../minecraft/blocks";
import { getCompletions } from "./completions";
import { composeDocument } from "./compose";
import { formatDocument } from "./format";
import { TOKEN_CLASSES, tokenizeSchematic } from "./highlight";
import { parseDocument } from "./parser";
import { readNames, renameDefinition } from "./references";

const parse = (text: string) => parseDocument(text, { isBlock });
const compose = (text: string, paramOverrides = {}) =>
  composeDocument(parse(text), { isBlock, isItem, paramOverrides });
const messages = (text: string) => compose(text).errors.map(({ message }) => message);
/** Every block with the properties that matter here. */
function blocksOf(text: string) {
  const { cells, size, errors } = compose(text);
  expect(errors).toEqual([]);
  return resolveBlocks(cells, size).blocks;
}

const LEGEND = `legend:
  S  = smooth_stone
  Sa = smooth_stone_slab
  Cb = copper_bulb
  Cf = campfire

`;

describe("blocks as values", () => {
  it("can be symbols of the legend, with the same notation as in a slice", () => {
    const one = (insert: string) => blocksOf(`${LEGEND}build:\n  ${insert}\n`)[0]!;
    expect(one("insert S").id).toBe("smooth_stone");
    expect(one("insert Sa:u { repeat: { x: 2 } }")).toMatchObject({
      id: "smooth_stone_slab",
      properties: { type: "top" },
    });
    expect(one("insert Cb[lit=true]").properties).toMatchObject({ lit: "true" });
    expect(one("insert cobblestone_slab:u").properties).toMatchObject({ type: "top" });
    expect(one('insert Sa + ":u"').properties).toMatchObject({ type: "top" });
    const square = 'insert "rectangle" { plane: xz, params: { size: 3 }';
    expect(one(`${square}, border: Sa:u, fill: S }`).properties).toMatchObject({ type: "top" });
  });

  it("can be params and what is given to them", () => {
    const text = `${LEGEND}subcomponent "post":
  params:
    top = stone
  insert top:u
  insert top { at: [0, 1, 0] }

build:
  insert "post" { params: { top: Sa } }
`;
    expect(blocksOf(text).map(({ id, properties }) => [id, properties.type])).toEqual([
      ["smooth_stone_slab", "top"],
      ["smooth_stone_slab", "bottom"],
    ]);
  });

  it("are not mixed up with keys, or with sums that need spaces", () => {
    const text = `${LEGEND}build:\n  insert S { at: [0, 0, 5], repeat: { x:2, -z:3 } }\n`;
    expect(blocksOf(text)).toHaveLength(6);
    const sum = "params:\n  a = 1\n  b = 2\n\nderived:\n  c = a+b\n\nbuild:\n  insert stone\n";
    expect(messages(sum)[0]).toContain("whitespace on both sides");
  });

  it("say what is wrong", () => {
    expect(messages(`${LEGEND}build:\n  insert Sb:u\n`)[0]).toContain('unknown variable "Sb"');
    expect(
      messages("params:\n  a = S\n\nlegend:\n  S = stone\n\nbuild:\n  insert a\n")[0],
    ).toContain("before it is declared");
  });

  const spot = `${LEGEND}build:\n  insert Sa:u { at: [0, 0, 0] }\n`;

  it("are renamed and coloured with the symbol", () => {
    const doc = parse(spot);
    const { references } = readNames(doc);
    const symbol = references.filter(({ definition }) => definition.name === "Sa");
    expect(symbol).toHaveLength(2);
    expect(renameDefinition(doc, symbol[0]!.definition, "Sl", isBlock)).toHaveProperty(
      "changes.length",
      2,
    );
    const { from, to, cls } = tokenizeSchematic(spot, { doc, isBlock });
    const at = spot.indexOf("Sa:u {");
    const token = (start: number) => {
      const i = [...from].findIndex((offset) => offset === start);
      return [spot.slice(from[i], to[i]), TOKEN_CLASSES[cls[i]!]];
    };
    expect(token(at)).toEqual(["Sa", "symbol"]);
    expect(token(at + 2)).toEqual([":u", "state"]);
  });

  it("are suggested, with their states", () => {
    const labels = (line: string) => {
      const source = `${LEGEND}build:\n  ${line}`;
      return getCompletions(source, source.length, {
        doc: parse(source),
        blockIds: allBlockIds,
        itemIds: allItemIds,
        blockProps: blockstateProperties,
        libraryEntries: () => [],
        resolveLibraryParts: () => [],
        explicit: false,
      })?.items.map(({ label }) => label);
    };
    expect(labels('insert "circle" { fill: S')).toEqual(expect.arrayContaining(["S", "Sa"]));
    expect(labels('insert "circle" { fill: Sa:')).toEqual(
      labels("slice { plane: xz }:\n    | Sa:"),
    );
    expect(labels("insert S")).toContain("Sa");
  });
});

describe("names in brackets", () => {
  const text = `params:
  [wide, deep] = [4, 3] { min: 1, max: 9 }

derived:
  area = [wide, deep]
  [a, b] = area

build:
  insert "stone" { repeat: { x: a, z: b } }
`;

  it("each stand for one item of a list", () => {
    const { size, params, errors } = compose(text);
    expect(errors).toEqual([]);
    expect(size).toEqual([4, 1, 3]);
    expect(params.map(({ name, value }) => [name, value])).toEqual([
      ["wide", 4],
      ["deep", 3],
    ]);
    expect(compose(text, { deep: 7 }).size).toEqual([4, 1, 7]);
  });

  it("can take a param that is a list", () => {
    const part = `subcomponent "floor":
  params:
    size = [1, 1]
  derived:
    [wide, deep] = size
  insert "stone" { repeat: { x: wide, z: deep } }

build:
  insert "floor" { params: { size: [2, 5] } }
`;
    expect(compose(part)).toMatchObject({ size: [2, 1, 5], errors: [] });
  });

  it("must be as many as there are items, and are all declared", () => {
    const wrong = (line: string) => messages(`derived:\n  ${line}\n\nbuild:\n  insert "stone"\n`);
    expect(wrong("[a, b] = [1, 2, 3]")).toEqual([
      "Line 2: 2 names in brackets need a list of 2, not a list of 3.",
    ]);
    expect(wrong("[a, b] = 5")[0]).toContain("need a list of 2, not");
    expect(wrong("[a, a] = [1, 2]")[0]).toContain('"a" is defined twice');
    expect(wrong("a, b = [1, 2]")[0]).toContain("go in brackets: [a, b]");
  });

  it("can be renamed one by one, and are kept by the formatter", () => {
    const doc = parse(text);
    const { references } = readNames(doc);
    const uses = references.filter(({ definition }) => definition.name === "wide");
    expect(uses).toHaveLength(2);
    expect(renameDefinition(doc, uses[0]!.definition, "width", isBlock)).toHaveProperty(
      "changes.length",
      2,
    );
    expect(formatDocument(text)).toBe(text);
  });
});
