import { expect, test } from "vite-plus/test";
import { entries, documentOf, resolveLibraryDocument } from "../library/catalog";
import { isBlock } from "../minecraft/resources";
import { parseDocument } from "./parser";
import { findReferences, readNames, referenceAt, renameDefinition } from "./references";

const FAN = `# Fan
params:
  exploded = false

slice "blade" { plane: xy }:
  | . |

subcomponent "inner-loop":
  params:
    turns = 2
`;
const TEXT = `# Test
imports:
  fan = "components/fan"

params:
  floors = 5 { min: 2, max: 13 }
  glass = white_stained_glass

derived:
  top = (floors + 1) * 2

legend:
  G  = glass
  G2 = global.glass
  Fr = item_frame

slice "wall" { plane: xy }:
  | G 1 | G2+Fr:e | {top > 3 ? "G" : "G2"} |

subcomponent "panel":
  params:
    floors = 2
    level = outer.floors
  legend:
    Gs = stone
  slice "own" { plane: xy }:
    | Gs 1 | G2 2 |
  insert "own" { at: [inner.floors, floors, level] }
  insert "wall"

build:
  insert "panel" { at: [0, top, 0], params: { level: floors, floors: 3 } }
  insert "fan.inner-loop" { params: { turns: floors } }
  insert fan { params: { exploded: true } }
  insert "wall" { params: { floors: 9 } }

notes:
  1 = { inventory: [floors + 1] } One
  2 = Two
`;
const parse = (text: string) => parseDocument(text, { isBlock });
const resolve = (path: string) => (path === "components/fan" ? parse(FAN) : undefined);

/** What the `nth` time that a word is in the text refers to: where that is, and its line. */
function at(word: string, nth = 0, text = TEXT) {
  let start = -1;
  for (let i = 0; i <= nth; i++) start = text.indexOf(word, start + 1);
  const ref = findReferences(parse(text), resolve).find((r) => r.start === start);
  if (!ref) return undefined;
  const { kind, path, within, start: to } = ref.definition;
  const inside = within?.match(/"(.*)"/)?.[1];
  const its = path ? FAN : text;
  const line = its
    .slice(its.lastIndexOf("\n", to) + 1)
    .split("\n")[0]
    .trim();
  return `${kind} ${path ? `${path} ` : ""}${inside ? `${inside} ` : ""}| ${line}`;
}

test("finds params, derived values and the legend, in brackets and templates too", () => {
  expect(parse(TEXT).errors).toEqual([]);
  expect(at("floors + 1")).toBe("param | floors = 5 { min: 2, max: 13 }");
  expect(at("glass\n  G2")).toBe("param | glass = white_stained_glass");
  expect(at("top > 3")).toBe("derived | top = (floors + 1) * 2");
  expect(at("G 1")).toBe("legend | G  = glass");
  expect(at("Fr:e")).toBe("legend | Fr = item_frame");
  expect(at("1 | G2+")).toBe("note | 1 = { inventory: [floors + 1] } One");
});

test("follows the scopes: a subcomponent hides what is outside it", () => {
  expect(at("Gs 1")).toBe("legend panel | Gs = stone");
  expect(at("G2 2")).toBe("legend | G2 = global.glass");
  expect(at("floors\n  legend")).toBe("param | floors = 5 { min: 2, max: 13 }");
  expect(at("floors, floors")).toBe("param panel | floors = 2");
  expect(at("floors, level]")).toBe("param panel | floors = 2");
  // The block, past the param of that name.
  expect(at("glass\n  Fr")).toBeUndefined();
});

test("knows what an insert places, and what it can be given", () => {
  expect(at('own" { at')).toBe('slice panel | slice "own" { plane: xy }:');
  expect(at('panel" { at')).toBe('subcomponent | subcomponent "panel":');
  expect(at("level: floors")).toBe("param panel | level = outer.floors");
  expect(at("floors: 3")).toBe("param panel | floors = 2");
  expect(at("floors: 9")).toBe("param | floors = 5 { min: 2, max: 13 }");
});

test("reaches into other schematics", () => {
  expect(at("components/fan")).toBe("schematic components/fan | # Fan");
  expect(at("fan.inner")).toBe('import | fan = "components/fan"');
  expect(at("inner-loop")).toBe('subcomponent components/fan | subcomponent "inner-loop":');
  expect(at("turns: ")).toBe("param components/fan inner-loop | turns = 2");
  expect(at("fan {")).toBe('import | fan = "components/fan"');
  expect(at("exploded: ")).toBe("param components/fan | exploded = false");
});

test("mentions the names that nothing defines", () => {
  const text = `params:
  wood = "oak_planks" { min: 1 }

legend:
  S = stone
  C = minecraft:chest

build { overlap: replace }:
  insert "observer:s" { at: [round(2 / 3), 0, 0], repeat: { x: 2 >> round } }
  insert "white_stained_glass" { params: { a: repeat-index } }

notes:
  1 = { inventory: ["redstone:5"] } One
`;
  const { mentions } = readNames(parse(text), resolve);
  for (const { start, end, name } of mentions) expect(text.slice(start, end)).toBe(name);
  expect(mentions.map(({ kind, name, of }) => [kind, name, of].filter(Boolean).join(" "))).toEqual([
    "word oak_planks",
    "option min param",
    "word stone",
    "word chest",
    "option overlap container",
    "value replace overlap",
    "word observer",
    "option at insert",
    "function round",
    "option repeat insert",
    "function round",
    "word white_stained_glass",
    "option params insert",
    "word repeat-index",
    "item redstone",
  ]);
});

/** The text after renaming what the `nth` of a word refers to, or why that cannot be done. */
function rename(word: string, name: string, nth = 0, text = TEXT) {
  let start = -1;
  for (let i = 0; i <= nth; i++) start = text.indexOf(word, start + 1);
  const doc = parse(text);
  const ref = referenceAt(findReferences(doc, resolve), start)!;
  const result = renameDefinition(doc, ref.definition, name, isBlock, resolve);
  if ("problem" in result) return result.problem;
  let out = text;
  for (const c of [...result.changes].reverse())
    out = out.slice(0, c.start) + c.text + out.slice(c.end);
  return out;
}

test("renames everywhere, but not what only has the same name", () => {
  const inner = rename("floors = 2", "storeys");
  expect(inner).toContain("    storeys = 2\n    level = outer.floors");
  expect(inner).toContain("at: [inner.storeys, storeys, level]");
  expect(inner).toContain("params: { level: floors, storeys: 3 }");
  expect(inner).toContain("top = (floors + 1) * 2");
  const symbol = rename("G 1", "Gl");
  expect(symbol).toContain("Gl  = glass");
  expect(symbol).toContain("| Gl 1 | G2+Fr:e |");
  expect(symbol).toContain("| Gs 1 | G2 2 |");
  expect(rename("wall", "outside")).toContain('insert "outside" { params: { floors: 9 } }');
  expect(rename("fan =", "vent")).toContain('insert "vent.inner-loop"');
});

test("does not rename to something that changes what names mean", () => {
  expect(rename("floors = 5", "top")).toBe('"top" already means something else here.');
  // Unless it is asked for with `outer.`, a subcomponent sees its own name first.
  expect(rename("floors = 5", "level")).toContain("level = outer.level");
  const plain = TEXT.replace("level = outer.floors", "level = glass == 1 ? 1 : 2");
  expect(rename("glass =", "level", 0, plain)).toBe('"level" already means something else here.');
  expect(rename("G 1", "G2")).toBe('"G2" already means something else here.');
  expect(rename("floors = 5", "two words")).toBe('"two words" cannot be a name here.');
  expect(rename("floors = 5", "")).toBe('"" cannot be a name here.');
});

test("knows every symbol, part and param of the schematics that come with the app", () => {
  const resolveShipped = (path: string) => resolveLibraryDocument(path, isBlock);
  for (const entry of entries) {
    const doc = documentOf(entry, isBlock);
    const references = findReferences(doc, resolveShipped);
    for (const { start, end, definition } of references)
      if (definition.kind !== "schematic")
        expect(doc.source.slice(start, end), entry.path).toBe(definition.name);
    const known = new Set(references.map((ref) => ref.start));
    for (const slice of [...doc.slices, ...doc.subcomponents.flatMap((s) => s.slices ?? [])])
      for (const { raw, span } of slice.layers.flat().flatMap((row) => row.cells))
        if (raw !== "." && !raw.startsWith("{"))
          expect(known.has(doc.source.indexOf(raw, span.start)), `${entry.path}: ${raw}`).toBe(
            true,
          );
  }
});
