import { describe, expect, it } from "vite-plus/test";
import { formatDocument } from "./format";

describe("v2 schematic formatter", () => {
  it("aligns pipe-delimited slice columns across layers and legend entries while preserving comments", () => {
    const messy = [
      "# Messy schematic",
      "tier: component",
      "",
      "legend:",
      "  S = smooth_stone",
      "  Cm = comparator",
      "  If = item_frame",
      "",
      'slice "ab" { plane: xy }:',
      "  # Layer 1",
      "  |.|Cm:w+If:e|S 1|",
      "  |  | S | . |",
      "",
      "  # Layer 2",
      "  | S | . |",
    ].join("\n");

    const formatted = formatDocument(messy);
    expect(formatted).toBe(
      [
        "# Messy schematic",
        "tier: component",
        "",
        "legend:",
        "  S  = smooth_stone",
        "  Cm = comparator",
        "  If = item_frame",
        "",
        'slice "ab" { plane: xy }:',
        "  # Layer 1",
        "  | . | Cm:w+If:e | S 1 |",
        "  | . | S         | .   |",
        "",
        "  # Layer 2",
        "  | S | .         | .   |",
      ].join("\n"),
    );
  });
});
