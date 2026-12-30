import { expect, it } from "vite-plus/test";
import { composeDocument } from "../language/compose";
import { parseDocument } from "../language/parser";
import { isBlock } from "../minecraft/resources";
import { readLock } from "./options";

it("reads whether a part is locked, with and without what is said where it is placed", () => {
  const doc = parseDocument(
    `params:
  on = true
legend:
  S = stone
slice "wall" { plane: xy, locked: true }:
  | S |
build:
  insert "wall"
  insert "wall" { at: [1, 0, 0], locked: false }
  insert "stone" { at: [2, 0, 0] }
  insert "stone" { at: [3, 0, 0], locked: on }
`,
    { isBlock },
  );
  const { parts, errors } = composeDocument(doc, { isBlock });
  expect(errors).toEqual([]);
  expect(parts.map(({ item, defines }) => readLock(item!, defines))).toEqual([
    { locked: true, usual: true },
    { locked: false, usual: true },
    { locked: false, usual: false },
    { locked: undefined, usual: false },
  ]);
});
