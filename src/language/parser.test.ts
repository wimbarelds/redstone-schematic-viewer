import { describe, expect, it } from "vite-plus/test";
import { parseDocument } from "./parser";

describe("v2 schematic AST parser", () => {
  it("parses a simple single-slice component with pipe-delimited rows and exact source spans", () => {
    const src = [
      "# Torch clock",
      "tier: component",
      "category: Clocks",
      "layout: 3D",
      "author: Etho, ilmango",
      "tags: Timing, Pulse",
      "",
      "legend:",
      "  S  = smooth_stone",
      "  Rt = redstone_torch",
      "  R  = redstone_wire",
      "",
      'slice "clock" { plane: xy }:',
      "  | .    | R    | . |",
      "  | Rt:w | S 1  |   |",
      "  | .    | Rt:u | . |",
      "",
      "notes:",
      "  1 = Output block",
    ].join("\n");

    const doc = parseDocument(src);
    expect(doc.errors).toEqual([]);
    expect(doc.title).toBe("Torch clock");
    expect(doc.tier).toBe("component");
    expect(doc.tags).toEqual(["Timing", "Pulse"]);
    expect(doc.attributes).toEqual({
      category: ["clocks"],
      layout: ["3d"],
      author: ["Etho", "ilmango"],
    });
    expect(doc.legend).toHaveLength(3);
    expect(doc.slices).toHaveLength(1);
    expect(doc.slices[0].layers).toHaveLength(1);
    expect(doc.slices[0].layers[0]).toHaveLength(3);
    expect(doc.slices[0].layers[0][1].cells[1]).toMatchObject({ raw: "S", notes: [1] });
    // Blank pipe cell `|   |` parses as air `.`
    expect(doc.slices[0].layers[0][1].cells[2]).toMatchObject({ raw: ".", notes: [] });
    expect(doc.notes).toHaveLength(1);
    expect(doc.notes[0]).toMatchObject({ number: 1, text: "Output block" });
  });

  it("allows one category and three layouts, and still reads older headers", () => {
    const messages = (text: string) => {
      const { errors, warnings } = parseDocument(text);
      return [errors.length, warnings.length];
    };
    expect(messages("category: clocks, logic")).toEqual([1, 0]);
    expect(messages("layout: round")).toEqual([1, 0]);
    expect(messages("complexity: easy")).toEqual([0, 1]);
    expect(messages("tier: module")).toEqual([0, 1]);
    expect(parseDocument("tier: module").tier).toBe("component");
  });

  it("parses multi-layer AB slices, subcomponents, inline slices, and multiline insert options", () => {
    const src = [
      "# Froglight farm",
      "tier: build",
      "variant: standard",
      "",
      "imports:",
      '  clock = "components/etho-hopper-clock/vertical"',
      "",
      "params:",
      "  width = 10 { min: 1, max: 32 }",
      "  delay-ticks = 64 { min: 8, max: 2560, step: 8 }",
      "",
      "derived:",
      "  items = delay-ticks / 8",
      "    >> round",
      "    >> clamp(1, 320)",
      "",
      "legend:",
      "  R = redstone_wire",
      "  G = white_stained_glass",
      "",
      'slice "ab" { plane: xy }:',
      "  | . | . | R |",
      "  | . | . | G |",
      "",
      "  | . | R | . |",
      "  | . | G | . |",
      "",
      'subcomponent "storage" { stack: z }:',
      '  insert "ab" { repeat: 5, flip: x }',
      "  slice { plane: xy }:",
      "    | . | . | R |",
      "    | . | . | G |",
      "",
      "build:",
      '  insert "storage" {',
      "    at: [0, 0, 0],",
      "    repeat: [",
      "      { count: 8, step: [1, 0, 1] },",
      "      { count: 8, step: [1, 0, -1] }",
      "    ],",
      "    repeat-overlap: { overlap: replace, mode: non-air }",
      "  }",
      "  insert clock { at: [0, 0, -4], rotate: 90ccw, params: { delay-ticks: 120 } }",
    ].join("\n");

    const doc = parseDocument(src);
    expect(doc.errors).toEqual([]);
    expect(doc.variant).toBe("standard");
    expect(doc.params).toHaveLength(2);
    expect(doc.params[0].options?.entries).toHaveLength(2);
    expect(doc.derived).toHaveLength(1);
    expect(doc.derived[0].expr.kind).toBe("pipe");
    expect(doc.imports).toHaveLength(1);
    expect(doc.imports[0]).toMatchObject({
      alias: "clock",
      path: "components/etho-hopper-clock/vertical",
    });

    // Multi-layer AB slice separated by blank line
    expect(doc.slices).toHaveLength(1);
    expect(doc.slices[0].name).toBe("ab");
    expect(doc.slices[0].layers).toHaveLength(2);

    // Subcomponent with insert + inline anonymous slice
    expect(doc.subcomponents).toHaveLength(1);
    expect(doc.subcomponents[0].items).toHaveLength(2);
    expect(doc.subcomponents[0].items[0].kind).toBe("insert");
    expect(doc.subcomponents[0].items[1].kind).toBe("slice");

    // Build block with multiline insert + span accuracy
    expect(doc.build?.items).toHaveLength(2);
    const firstInsert = doc.build!.items[0];
    expect(firstInsert.kind).toBe("insert");
    if (firstInsert.kind === "insert") {
      expect(src.slice(firstInsert.span.start, firstInsert.span.end)).toMatch(
        /^insert "storage" \{[\s\S]*\}$/,
      );
      const atOpt = firstInsert.options?.entries.find((e) => e.key === "at");
      expect(atOpt).toBeDefined();
      expect(src.slice(atOpt!.value.span.start, atOpt!.value.span.end)).toBe("[0, 0, 0]");
    }
  });

  it("parses inventory expressions in notes and inline spaces inside cell expressions/brackets", () => {
    const src = [
      "legend:",
      "  Cp = composter",
      "  Rp = repeater",
      "",
      'slice "a" { plane: xy }:',
      "  | Cp[level=7, lit=true] 1 | Rp:e{rem + 1} |",
      "",
      "notes:",
      '  1 = { inventory: [stack("cobblestone", items)] } Hopper delay items',
    ].join("\n");

    const doc = parseDocument(src);
    expect(doc.errors).toEqual([]);
    expect(doc.slices[0].layers[0][0].cells[0]).toMatchObject({
      raw: "Cp[level=7, lit=true]",
      notes: [1],
    });
    expect(doc.slices[0].layers[0][0].cells[1]).toMatchObject({
      raw: "Rp:e{rem + 1}",
      notes: [],
    });
    expect(doc.notes).toHaveLength(1);
    expect(doc.notes[0].inventoryExpr?.kind).toBe("object");
    expect(doc.notes[0].text).toBe("Hopper delay items");
  });

  it("reports clear errors for non-pipe rows, tab indentation, and duplicate names", () => {
    const src = ['slice "a":', "\t| S |", 'slice "a":', "  S  S"].join("\n");
    const doc = parseDocument(src);
    expect(doc.errors.some((e) => /tabs/.test(e.message))).toBe(true);
    expect(doc.errors.some((e) => /already defined/.test(e.message))).toBe(true);
    expect(doc.errors.some((e) => /pipe-delimited/.test(e.message))).toBe(true);
  });
});
