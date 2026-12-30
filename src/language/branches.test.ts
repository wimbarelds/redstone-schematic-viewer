import { describe, expect, it } from "vite-plus/test";
import { allItemIds } from "../minecraft/items";
import { allBlockIds, blockstateProperties, isBlock } from "../minecraft/resources";
import { groupBuildItemsIntoSubcomponent } from "./ast-edit";
import { getCompletions } from "./completions";
import { composeDocument } from "./compose";
import type { Value } from "./expr";
import { formatDocument, reorderDocumentSections } from "./format";
import { parseDocument } from "./parser";
import { findReferences, renameDefinition } from "./references";

const PARAMS = "params:\n  size = 1\n  on = false\n";

function place(source: string, params: Record<string, Value> = {}) {
  const doc = parseDocument(source, { isBlock });
  const { cells, errors, parts, instances } = composeDocument(doc, {
    isBlock,
    paramOverrides: params,
  });
  return {
    blocks: cells.map(({ cell }) => cell.id).sort(),
    errors: errors.map(({ message }) => message),
    warnings: doc.warnings.map(({ message }) => message),
    parts: parts.map(({ label, copies }) => `${label} ${copies}`),
    instances,
  };
}

/** The message for a build with these lines in it. */
const problem = (...lines: string[]) => {
  const { errors, warnings } = place(`${PARAMS}build:\n  ${lines.join("\n  ")}\n`);
  return [...errors, ...warnings].join(" / ");
};

const CHAIN = `${PARAMS}build:
  insert "stone"
  if (size > 5): # a comment
    insert "glass" { at: [1, 0, 0] }

  # Another one
  else-if (size > 2):
    slice as "wall" { plane: xy, at: [1, 0, 0] }:
      | D | D |
    if (on):
      insert "dirt" { at: [5, 0, 0] }
  else:
    insert "gravel" { at: [1, 0, 0] }
`.replace("build:", "legend:\n  D = diamond_block\nbuild:");

describe("if, else-if and else", () => {
  it("places only the first branch whose condition holds", () => {
    expect(place(CHAIN).errors).toEqual([]);
    expect(place(CHAIN).blocks).toEqual(["gravel", "stone"]);
    expect(place(CHAIN, { size: 3 }).blocks).toEqual(["diamond_block", "diamond_block", "stone"]);
    expect(place(CHAIN, { size: 3, on: true }).blocks).toContain("dirt");
    expect(place(CHAIN, { size: 9, on: true }).blocks).toEqual(["glass", "stone"]);
  });

  it("keeps what is not placed in the list of parts", () => {
    expect(place(CHAIN).parts).toEqual(["stone 1", "glass 0", "wall 0", "dirt 0", "gravel 1"]);
    expect(place(CHAIN).instances).toHaveLength(5);
  });

  it("works in a subcomponent, with its own params, and takes no room in a stack", () => {
    const source = `subcomponent "a" { stack: x }:
  params:
    middle = true
  slice "s" { plane: xy }:
    | D |
  insert "stone"
  if (middle):
    insert "s"
  insert "glass"
build:
  insert "a"
  insert "a" { at: [0, 0, 5], params: { middle: false } }
`;
    const doc = parseDocument(`legend:\n  D = dirt\n${source}`, { isBlock });
    expect([...doc.errors, ...doc.warnings]).toEqual([]);
    const { cells, errors } = composeDocument(doc, { isBlock });
    expect(errors).toEqual([]);
    expect(cells.map(({ pos, cell }) => `${pos.join()} ${cell.id}`).sort()).toEqual([
      "0,0,0 stone",
      "0,0,5 stone",
      "1,0,0 dirt",
      "1,0,5 glass",
      "2,0,0 glass",
    ]);
  });

  it("does not read a condition that does not matter", () => {
    const source = `${PARAMS}  list = [true]
build:
  insert "stone"
  if (size == 1):
    insert "glass" { at: [1, 0, 0] }
  else-if (list[size]):
    insert "dirt"
`;
    expect(place(source).errors).toEqual([]);
    expect(place(source, { size: 5 }).errors).toHaveLength(1);
  });

  it("says what is wrong", () => {
    const body = '  insert "stone"';
    expect(problem("if on:", body)).toContain("goes in parentheses: if (condition):");
    expect(problem("if (on)", body)).toContain('missing ":" at the end: if (condition):');
    expect(problem("if (on) || (on):", body)).toContain("the whole condition goes in parentheses");
    expect(problem("if ():", body)).toContain("if needs a condition");
    expect(problem("if (on:", body)).toContain('unclosed "("');
    expect(problem('if (on): insert "stone"')).toContain("goes on the lines below it");
    expect(problem("if (size):", body)).toContain('"if" expected a boolean, got number.');
    expect(problem("if (nothing):", body)).toContain("nothing");
    expect(problem("else:", body)).toContain("this else has no if before it");
    expect(problem("if (on):", body, "else if (on):", body)).toContain(
      "else-if instead of else if",
    );
    expect(problem("if (on):", body, "elif (on):", body)).toContain("else-if instead of elif");
    expect(problem("if (on):", body, "else:", body, "else:", body)).toContain("which goes last");
    expect(problem("if (on):", body, "else (on):", body)).toContain("an else has no condition");
    expect(problem("if (on):", body, "  params:")).toContain("inside if");
    expect(problem("if (on):", 'insert "stone"')).toContain("nothing in this if");
    expect(problem("if (on):", body, "if (on):", body, "else:", body)).toBe("");
  });

  it("finds and renames what is in a condition", () => {
    const doc = parseDocument(CHAIN, { isBlock });
    const uses = findReferences(doc).filter(({ definition }) => definition.name === "size");
    expect(uses).toHaveLength(3);
    const renamed = renameDefinition(doc, uses[0]!.definition, "width", isBlock);
    expect("changes" in renamed && renamed.changes).toHaveLength(3);
  });

  it("stays as it is when the text is tidied", () => {
    expect(formatDocument(CHAIN)).toBe(CHAIN);
    const sub = `subcomponent "a":\n  if (true):\n    insert "stone"\n  else:\n    insert "dirt"\n`;
    expect(reorderDocumentSections(sub)).toBe(sub);
  });

  it("groups items of one branch only", () => {
    const source = `build:
  if (true):
    insert "stone"
    insert "glass" { at: [1, 0, 0] }
  insert "dirt" { at: [2, 0, 0] }
`;
    const doc = parseDocument(source, { isBlock });
    const { text } = groupBuildItemsIntoSubcomponent(source, doc, [0, 1], "a", { isBlock })!;
    expect(text).toContain('  if (true):\n    insert "a" { at: [0, 0, 0] }\n  insert "dirt"');
    expect(text).toContain('subcomponent "a":\n  insert "stone"');
    expect(() => groupBuildItemsIntoSubcomponent(source, doc, [1, 2])).toThrow("same branch");
  });

  it("is suggested, with names for the condition and an else where one can go", () => {
    const labels = (source: string) => {
      const at = source.indexOf("^");
      const written = source.replace("^", "");
      const found = getCompletions(written, at, {
        doc: parseDocument(written, { isBlock }),
        blockIds: allBlockIds,
        itemIds: allItemIds,
        blockProps: blockstateProperties,
        libraryEntries: () => [],
      });
      return found?.items.map(({ label }) => label) ?? [];
    };
    expect(labels("build:\n  i^")).toEqual(["insert", "if", "slice"]);
    expect(labels(`${PARAMS}build:\n  if (si^`)[0]).toBe("size");
    expect(labels(`${PARAMS}build:\n  if (size > 1 && o^):`)[0]).toBe("on");
    const branch = 'build:\n  if (true):\n    insert "stone"\n';
    expect(labels(`${branch}  el^`)).toEqual(["else", "else-if"]);
    expect(labels(`${branch}    el^`)).toEqual([]);
    expect(labels(`${branch}    ins^`)).toEqual(["insert"]);
    expect(labels('subcomponent "a":\n  if (true):\n    p^')).not.toContain("params:");
  });
});
