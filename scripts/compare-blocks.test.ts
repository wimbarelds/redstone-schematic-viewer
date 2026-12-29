import { expect, test } from "vite-plus/test";
import { composeDocument } from "../src/language/compose";
import { parseDocument } from "../src/language/parser";
import { listBlocks } from "../src/language/simplify";
import { compareBlocks, packBlocks } from "./compare-blocks";

const pack = (source: string) => {
  const scene = composeDocument(parseDocument(source));
  expect(scene.errors).toEqual([]);
  return packBlocks(listBlocks(scene));
};
const compare = (before: string, after: string) =>
  compareBlocks(pack(before), pack(after)).map(
    ({ text, places }) => `${text} at ${places.join(" ")}`,
  );
const slice = (rows: string, notes = "") => `legend:
${["stone", "dirt", "glass", "tnt", "hopper", "repeater", "comparator"].map((id) => `  ${id} = ${id}`).join("\n")}
build:
  slice { plane: xy }:
${rows}
${notes}`;

test("the same changes are taken together, with only the states that differ", () => {
  const before = slice("    | stone | stone | hopper:w | repeater:e |");
  const after = slice("    | dirt | dirt | hopper:d | comparator:w |");
  expect(compare(before, before)).toEqual([]);
  expect(compare(before, after)).toEqual([
    "stone -> dirt at 0,0,0 1,0,0",
    "hopper: facing west -> down at 2,0,0",
    "repeater -> comparator: facing west -> east at 3,0,0",
  ]);
});

test("a row at any side does not make the rest look different", () => {
  const rows = ["    | glass | dirt |", "    | stone | hopper:d |"];
  const [before, above] = [slice(rows.join("\n")), slice(["    | tnt | . |", ...rows].join("\n"))];
  expect(compare(before, above)).toEqual(["added: tnt[unstable=false] at 0,2,0"]);
  expect(compare(above, before)).toEqual(["gone: tnt[unstable=false] at 0,2,0"]);
  const below = slice([...rows, "    | tnt | . |"].join("\n"));
  expect(compare(before, below)).toEqual(["added: tnt[unstable=false] at 0,0,0"]);
  const moved = `build:\n  insert "stone" { at: [5, 0, 0] }\n  insert "dirt" { at: [6, 0, 0] }\n`;
  expect(compare(moved, moved.replace("5,", "2,").replace("6,", "3,"))).toEqual([]);
});

test("notes are compared by slot and by text", () => {
  const filter = (item: string, filler: string, text: string) =>
    slice(
      "    | hopper:d 1 | stone |",
      `notes:\n  1 = { inventory: ["${item}"] >> add("${filler}", 4) } ${text}\n`,
    );
  const potion = "splash_potion[potion_contents=healing]";
  expect(compare(filter("bone:41", "stick", "Rename"), filter(potion, "string", "Filter"))).toEqual(
    [
      `inventory: "bone:41" -> "${potion}:1" at 0,0,0`,
      'inventory: "stick:1" -> "string:1" at 0,0,0',
      'note "Rename" -> "Filter" at 0,0,0',
    ],
  );
  const plain = slice("    | hopper:d | stone |");
  expect(compare(plain, slice("    | hopper:d 1 | stone |", "notes:\n  1 = Input\n"))).toEqual([
    "note added: Input at 0,0,0",
  ]);
});
