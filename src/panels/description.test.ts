import { describe, expect, it } from "vite-plus/test";
import { readDescription } from "./description";
import { parseDocument } from "../language/parser";
import { formatDocument, reorderDocumentSections } from "../language/format";

const source = `# Fan
tags: decoration

description:
  Turns by itself, at #1 speed:
  "fast".

  Build it in this order:
  1. The frame
  2. The blades, from
     left to right
  - Any colour

legend:
  S = stone

slice "blade" { plane: xy }:
  | S |
`;

describe("description", () => {
  it("is read as written, without its indentation", () => {
    const doc = parseDocument(source);
    expect(doc.errors).toEqual([]);
    expect(doc.description).toBe(
      'Turns by itself, at #1 speed:\n"fast".\n\nBuild it in this order:\n1. The frame\n2. The blades, from\n   left to right\n- Any colour',
    );
    expect(parseDocument("# Fan\ndescription: Turns by itself").description).toBe(
      "Turns by itself",
    );
  });

  it("has paragraphs and lists", () => {
    expect(readDescription(parseDocument(source).description!)).toEqual([
      { kind: "text", text: 'Turns by itself, at #1 speed: "fast".' },
      { kind: "text", text: "Build it in this order:" },
      { kind: "steps", items: ["The frame", "The blades, from left to right"] },
      { kind: "bullets", items: ["Any colour"] },
    ]);
  });

  it("keeps its place and its text when the schematic is formatted", () => {
    expect(formatDocument(source)).toBe(source);
    expect(reorderDocumentSections(source)).toBe(source);
    const [head, description, ...rest] = source.split(/\n\n(?=description:|legend:|slice)/);
    const shuffled = [head, ...rest.map((s) => s.trimEnd()), description].join("\n\n") + "\n";
    expect(parseDocument(shuffled).errors).toHaveLength(1);
    expect(reorderDocumentSections(shuffled)).toBe(source);
  });
});
