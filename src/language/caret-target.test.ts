import { describe, expect, it } from "vite-plus/test";
import { resolveBlocks } from "../minecraft/blocks";
import { isItem } from "../minecraft/items";
import { isBlock } from "../minecraft/resources";
import { findCaretTarget, findSpanForBlock } from "./caret-target";
import { composeDocument } from "./compose";
import { parseDocument } from "./parser";

function setup(source: string, extraDocs: Record<string, string> = {}) {
  const doc = parseDocument(source, { isBlock });
  const scene = composeDocument(doc, {
    isBlock,
    isItem,
    resolveSchematic: (path) => {
      const txt = extraDocs[path];
      return txt ? parseDocument(txt, { isBlock }) : undefined;
    },
  });
  const resolved = resolveBlocks(scene.cells, scene.size);
  return { doc, scene, blocks: resolved.blocks };
}

describe("findCaretTarget", () => {
  it("highlights all that is in the branch of an if", () => {
    const src = `subcomponent "a":
  if (true):
    insert "stone" { repeat: { x: 3 } }
build:
  insert "a"
  if (true):
    insert "glass" { at: [0, 1, 0] }
    if (true):
      insert "dirt" { at: [0, 2, 0] }
  else:
    insert "gravel"
`;
    const { doc, scene, blocks } = setup(src);
    const at = (text: string, from = 0) => {
      const target = findCaretTarget(doc, src.indexOf(text, from) + 1, blocks, scene.instances);
      return target?.blocks.map(({ id }) => id).sort();
    };
    expect(at("if (true)")).toEqual(["stone", "stone", "stone"]);
    expect(at("if (true)", src.indexOf("build:"))).toEqual(["dirt", "glass"]);
    expect(at("if (true)", src.indexOf("glass"))).toEqual(["dirt"]);
    expect(at("else:")).toBeUndefined();
  });

  it("highlights a single pipe cell (and all its repeated copies), row, slice, legend, note, subcomponent, and insert", () => {
    const src = `# Caret test
tier: build

imports:
  mini = "components/mini"

legend:
  S = smooth_stone
  R = redstone_wire
  L = redstone_lamp

slice "panel" { plane: xy }:
  | R 1 | L |
  | S   | S |

subcomponent "pair" { stack: z }:
  insert "panel" { repeat: 2 }

build:
  insert "pair" { at: [0, 0, 0] }
  insert mini   { at: [4, 0, 0] }

notes:
  1 = Input wire
`;
    const miniDoc = `# Mini
legend:
  O = obsidian
build:
  slice { plane: xy }:
    | O |
`;
    const { doc, scene, blocks } = setup(src, { "components/mini": miniDoc });
    expect(scene.errors).toEqual([]);

    // 1. Caret on `R 1` cell -> 2 copies (from repeat: 2)
    const rCellOff = src.indexOf("R 1") + 1;
    const cellHit = findCaretTarget(doc, rCellOff, blocks, scene.instances);
    expect(cellHit?.blocks.length).toBe(2);
    expect(cellHit?.blocks.every((b) => b.id === "redstone_wire")).toBe(true);

    // 2. Caret on `|` delimiter in first row -> whole row (4 blocks across 2 repeats)
    const rowOff = src.indexOf("| R 1");
    const rowHit = findCaretTarget(doc, rowOff, blocks, scene.instances);
    expect(rowHit?.blocks.length).toBe(4);

    // 3. Caret on `slice "panel"` header -> all 8 blocks of the slice
    const sliceOff = src.indexOf('slice "panel"') + 4;
    const sliceHit = findCaretTarget(doc, sliceOff, blocks, scene.instances);
    expect(sliceHit?.blocks.length).toBe(8);

    // 4. Caret on `subcomponent "pair"` header -> all 8 blocks of the subcomponent
    const subOff = src.indexOf('subcomponent "pair"') + 5;
    const subHit = findCaretTarget(doc, subOff, blocks, scene.instances);
    expect(subHit?.blocks.length).toBe(8);

    // 5. Caret on `insert mini` -> 1 obsidian block
    const insMiniOff = src.indexOf("insert mini") + 8;
    const insHit = findCaretTarget(doc, insMiniOff, blocks, scene.instances);
    expect(insHit?.blocks.length).toBe(1);
    expect(insHit?.blocks[0]!.id).toBe("obsidian");

    // 6. Caret on `imports:` line `mini = ...` -> 1 obsidian block
    const useOff = src.indexOf('mini = "components/mini"') + 2;
    const useHit = findCaretTarget(doc, useOff, blocks, scene.instances);
    expect(useHit?.blocks.length).toBe(1);
    expect(useHit?.blocks[0]!.id).toBe("obsidian");

    // 7. Caret on `legend:` entry `S = smooth_stone` -> 4 smooth_stone blocks
    const legOff = src.indexOf("S = smooth_stone") + 5;
    const legHit = findCaretTarget(doc, legOff, blocks, scene.instances);
    expect(legHit?.blocks.length).toBe(4);
    expect(legHit?.blocks.every((b) => b.id === "smooth_stone")).toBe(true);

    // 8. Caret on `notes:` entry `1 = Input wire` -> 2 wire blocks tagged with note 1
    const noteOff = src.indexOf("1 = Input wire") + 4;
    const noteHit = findCaretTarget(doc, noteOff, blocks, scene.instances);
    expect(noteHit?.blocks.length).toBe(2);

    // 9. Caret on title comment -> null
    expect(findCaretTarget(doc, 3, blocks, scene.instances)).toBeNull();

    // 10. Reverse lookup (3D click -> editor span)
    const wireBlock = blocks.find((b) => b.id === "redstone_wire")!;
    const viewerSpan = findSpanForBlock(wireBlock, scene.instances, false)!;
    expect(src.slice(viewerSpan.start, viewerSpan.end)).toBe("R 1");

    const composeSpan = findSpanForBlock(wireBlock, scene.instances, true)!;
    expect(src.slice(composeSpan.start, composeSpan.end)).toContain('insert "pair"');

    // Imported block (no root cellSpan) falls back cleanly to its `insert` line in Viewer mode too
    const obsBlock = blocks.find((b) => b.id === "obsidian")!;
    const obsSpan = findSpanForBlock(obsBlock, scene.instances, false)!;
    expect(src.slice(obsSpan.start, obsSpan.end)).toContain("insert mini");
  });
});
