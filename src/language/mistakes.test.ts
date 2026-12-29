// The messages for what is written wrong: where it is, and what to write instead.
import { expect, test } from "vite-plus/test";
import { isItem } from "../minecraft/items";
import { isBlock } from "../minecraft/resources";
import { composeDocument } from "./compose";
import { parseDocument } from "./parser";

const compose = (text: string, files: Record<string, string> = {}) =>
  composeDocument(parseDocument(text, { isBlock }), {
    isBlock,
    isItem,
    resolveSchematic: (path) =>
      Object.hasOwn(files, path) ? parseDocument(files[path]!, { isBlock }) : undefined,
  });
const messages = (text: string, files?: Record<string, string>) =>
  compose(text, files).errors.map((e) => e.message);
const inBuild = (line: string) => messages(`build:\n  ${line}\n`);

test("an option that does not exist is an error everywhere", () => {
  expect(messages('slice "a" { plain: xz }:\n  | . |\nbuild:\n  insert "a"\n')).toEqual([
    'Line 1: slice has no option "plain" (it has plane, stack, at, offset, rotate, flip, repeat, repeat-step, repeat-gap, repeat-overlap, overlap, overlap-mode, interactive).',
  ]);
  expect(inBuild('insert "stone" { pos: [9, 9, 9] }')).toEqual([
    expect.stringMatching(/^Line 2: insert has no option "pos" \(it has at, offset, rotate, /),
  ]);
  expect(messages('params:\n  w = 4 { minimum: 1 }\nbuild:\n  insert "stone"\n')).toEqual([
    'Line 2: param has no option "minimum" (it has min, max, step, options).',
  ]);
  expect(messages('build { stak: x }:\n  insert "stone"\n')).toEqual([
    'Line 1: build has no option "stak" (it has stack, overlap, overlap-mode).',
  ]);
  expect(inBuild('insert "stone" { repeat: { x: 2 }, repeat-gap: { y: 1 } }')).toEqual([
    'Line 2: there is no "y" in repeat (it has x).',
  ]);
  expect(inBuild('insert "stone" { repeat: [{ count: 2, steps: [1, 0, 0], axis: x }] }')).toEqual([
    'Line 2: an entry of repeat has no "steps" (it has count, axis, gap, step, offset).',
  ]);
});

test("the legend cannot take a name that exists", () => {
  const legend = (line: string, before = "") =>
    messages(`${before}legend:\n  ${line}\nbuild:\n  insert "stone"\n`);
  expect(legend("stone = smooth_stone")).toEqual([
    'Line 2: "stone" is already the name of a block, so the legend needs another symbol.',
  ]);
  expect(legend("size = glass", "params:\n  size = 3\n")).toEqual([
    'Line 4: "size" is already the name of a param, so the legend needs another symbol.',
  ]);
  // A cell can only have symbols, so this is how to write a block in full.
  expect(legend("stone = stone")).toEqual([]);
  expect(legend("S = stone")).toEqual([]);
  expect(
    messages(
      'legend:\n  S = stone\nsubcomponent "a":\n  legend:\n    S = glass\n  slice:\n    | S |\nbuild:\n  insert "a"\n',
    ),
  ).toEqual([
    'Line 5: "S" is already the name of a symbol of the document, so the legend needs another symbol.',
  ]);
});

test("a shape with blocks needs a plane, and an outline does not", () => {
  expect(messages('shape "floor":\n  draw "circle" { block: stone }\n')).toEqual([
    'Line 1: a shape needs a plane, such as shape "floor" { plane: xz } to lie flat (or xy or zy to stand up).',
  ]);
  expect(messages('build:\n  shape:\n    draw "circle" { block: stone }\n')).toHaveLength(1);
  expect(messages('shape "ring":\n  draw "circle"\n')).toEqual([]);
});

test("a tag has no spaces", () => {
  expect(messages('tags: wool, hostile mobs\nbuild:\n  insert "stone"\n')).toEqual([
    'Line 1: a tag has no spaces, so write "hostile-mobs".',
  ]);
});

test("messages have their line, and say what to write", () => {
  expect(messages('slice "row" { plane: xz }:\n  | . |\nbuild:\n  insert row\n')).toEqual([
    'Line 4: a slice is written in quotes: insert "row".',
  ]);
  expect(inBuild("insert ston")).toEqual(['Line 2: unknown variable "ston".']);
  expect(inBuild('insert "repeater:e0"')).toEqual([
    expect.stringContaining('"0" is not a setting of repeater. It takes a delay from 1 to 4'),
  ]);
  expect(messages('params:\n  a = 1+2\nbuild:\n  insert "stone"\n')[0]).toMatch(
    /^Line 2: binary operator/,
  );
});

test("a mistake in another schematic is shown at its insert, once", () => {
  const files = { "a/b": "build:\n  insert ston\n", "a/c": 'build:\n  insert "a/b"\n' };
  const text = 'build:\n\n  insert "a/c" { repeat: { x: 2 } }\n';
  const { errors } = compose(text, files);
  expect(errors.map((e) => e.message)).toEqual([
    'Line 3: in "a/c", line 2: in "a/b", line 2: unknown variable "ston".',
  ]);
  expect(text.slice(errors[0]!.span!.start)).toMatch(/^insert "a\/c"/);
});
