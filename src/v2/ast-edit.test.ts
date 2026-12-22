import { describe, expect, it } from "vite-plus/test";
import {
  addInsertToDocument,
  deleteBuildItem,
  deleteBuildItems,
  duplicateBuildItem,
  duplicateBuildItems,
  groupBuildItemsIntoSubcomponent,
  moveBuildItem,
  nudgeInserts,
  setInsertOption,
  setInsertParam,
} from "./ast-edit";
import type { InsertNode } from "./ast";
import { composeDocument } from "./compose";
import { parseDocument } from "./parser";

describe("v2 surgical AST editor", () => {
  it("surgically updates, adds, and removes insert options while preserving comments & formulas", () => {
    const src = [
      "# Build",
      "build:",
      "  # Keep this comment",
      '  insert "clock" { at: [0, 0, 0], rotate: 90cw }',
      '  insert "smooth_stone" { at: [width + 1, 0, 0] }',
    ].join("\n");

    let doc = parseDocument(src);
    const first = doc.build!.items[0];
    expect(first.kind).toBe("insert");
    if (first.kind !== "insert") return;

    // Update existing `at:`
    let next = setInsertOption(src, first, "at", "[2, 1, -3]");
    expect(next).toContain("# Keep this comment");
    expect(next).toContain('insert "clock" { at: [2, 1, -3], rotate: 90cw }');
    expect(next).toContain('insert "smooth_stone" { at: [width + 1, 0, 0] }');

    // Add new `flip:`
    doc = parseDocument(next);
    next = setInsertOption(next, doc.build!.items[0] as typeof first, "flip", "x");
    expect(next).toContain('insert "clock" { at: [2, 1, -3], rotate: 90cw, flip: x }');

    // Remove `rotate:`
    doc = parseDocument(next);
    next = setInsertOption(next, doc.build!.items[0] as typeof first, "rotate", null);
    expect(next).toContain('insert "clock" { at: [2, 1, -3], flip: x }');

    // Set param inside `params: { ... }`
    doc = parseDocument(next);
    next = setInsertParam(next, doc.build!.items[0] as typeof first, "delay-ticks", "120");
    expect(next).toContain("params: { delay-ticks: 120 }");
    expect(parseDocument(next).errors).toEqual([]);
  });

  it("supports move, duplicate, and delete on build items", () => {
    const src = [
      "build:",
      '  insert "smooth_stone" { at: [0, 0, 0] }',
      '  insert "glass" { at: [1, 0, 0] }',
    ].join("\n");

    let doc = parseDocument(src);
    let next = moveBuildItem(src, doc, 0, 1);
    expect(next).toBe(
      [
        "build:",
        '  insert "glass" { at: [1, 0, 0] }',
        '  insert "smooth_stone" { at: [0, 0, 0] }',
      ].join("\n"),
    );

    doc = parseDocument(next);
    next = duplicateBuildItem(next, doc.build!.items[0].span);
    expect(parseDocument(next).build?.items).toHaveLength(3);

    doc = parseDocument(next);
    next = deleteBuildItem(next, doc.build!.items[0].span);
    expect(parseDocument(next).build?.items).toHaveLength(2);
  });

  it("adds library inserts with `imports:` alias and upgrades a single-slice schematic into `build:`", () => {
    const singleSlice = [
      "# Mini build",
      "legend:",
      "  S = smooth_stone",
      "",
      "slice { plane: xy }:",
      "  | S |",
      "",
      "notes:",
      "  1 = Note",
    ].join("\n");

    const doc = parseDocument(singleSlice);
    const next = addInsertToDocument(singleSlice, doc, {
      target: "components/etho-hopper-clock",
      isLibraryPath: true,
      optionsText: "{ at: [2, 0, 0] }",
    });

    const parsed = parseDocument(next);
    expect(parsed.errors).toEqual([]);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.imports).toHaveLength(1);
    expect(parsed.imports[0]).toMatchObject({
      alias: "etho-hopper-clock",
      path: "components/etho-hopper-clock",
    });
    expect(parsed.slices[0].name).toBe("main");
    expect(parsed.build?.items).toHaveLength(2);
    expect(parsed.notes).toHaveLength(1);
  });

  it("supports multi-select nudge, duplicate, delete, and grouping into a subcomponent", () => {
    const src = [
      "# Multi-select build",
      "build:",
      '  insert "smooth_stone" { at: [2, 0, 0] }',
      '  insert "glass" { at: [5, 1, 2], repeat: { z: 2 } }',
      '  insert "obsidian" { at: [10, 0, 0] }',
    ].join("\n");

    // 1. Multi-nudge items 0 and 1 by [+1, +2, -1]
    let doc = parseDocument(src);
    const nudged = nudgeInserts(
      src,
      [doc.build!.items[0] as InsertNode, doc.build!.items[1] as InsertNode],
      [1, 2, -1],
    );
    expect(nudged.skipped).toBe(0);
    expect(nudged.text).toContain('insert "smooth_stone" { at: [3, 2, -1] }');
    expect(nudged.text).toContain('insert "glass" { at: [6, 3, 1], repeat: { z: 2 } }');
    expect(nudged.text).toContain('insert "obsidian" { at: [10, 0, 0] }');

    // 2. Group items 0 and 1 into a subcomponent and verify identical 3D block coordinates!
    const beforeScene = composeDocument(parseDocument(src));
    doc = parseDocument(src);
    const grouped = groupBuildItemsIntoSubcomponent(src, doc, [0, 1], "cluster");
    expect(grouped).not.toBeNull();
    expect(grouped!.groupName).toBe("cluster");
    expect(grouped!.groupIndex).toBe(0);

    const afterDoc = parseDocument(grouped!.text);
    expect(afterDoc.errors).toEqual([]);
    expect(afterDoc.subcomponents).toHaveLength(1);
    expect(afterDoc.subcomponents[0].name).toBe("cluster");
    expect(afterDoc.build?.items).toHaveLength(2);
    expect(grouped!.text).toContain('insert "cluster" { at: [2, 0, 0] }');

    const afterScene = composeDocument(afterDoc);
    expect(afterScene.errors).toEqual([]);
    const coords = (s: typeof beforeScene) =>
      s.cells.map((c) => `${c.pos.join(",")}:${c.cell.id}`).sort();
    expect(coords(afterScene)).toEqual(coords(beforeScene));

    // 3. Multi-duplicate & multi-delete
    const dupRes = duplicateBuildItems(src, parseDocument(src), [0, 2]);
    expect(dupRes.newIndices).toEqual([3, 4]);
    expect(parseDocument(dupRes.text).build?.items).toHaveLength(5);

    const dupDoc = parseDocument(dupRes.text);
    const delText = deleteBuildItems(dupRes.text, [
      dupDoc.build!.items[3].span,
      dupDoc.build!.items[4].span,
    ]);
    expect(parseDocument(delText).build?.items).toHaveLength(3);
  });
});
