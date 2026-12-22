import { describe, expect, it } from "vite-plus/test";
import { isBlock } from "../resources";
import { TOKEN_CLASSES, tokenizeSchematic, type TokenClass } from "./highlight";
import { parseDocument } from "./parser";

function extractTokens(source: string) {
  const doc = parseDocument(source, { isBlock });
  const tok = tokenizeSchematic(source, { doc, isBlock });
  const list: Array<{ text: string; cls: TokenClass; from: number; to: number }> = [];
  for (let i = 0; i < tok.cls.length; i++) {
    const from = tok.from[i]!;
    const to = tok.to[i]!;
    list.push({
      text: source.slice(from, to),
      cls: TOKEN_CLASSES[tok.cls[i]!]!,
      from,
      to,
    });
  }
  return list;
}

describe("tokenizeSchematic", () => {
  it("emits strictly sorted, non-overlapping tokens across a full v2 schematic", () => {
    const src = `# Etho hopper clock
tier: component
params:
  delay-ticks = 64 { min: 8, max: 2560 }
derived:
  items = delay-ticks / 8 >> round >> clamp(1, 320)
use:
  ext = "components/comparator-pulse-extender"
legend:
  H = hopper
  Cm = comparator
  Cb = waxed_copper_bulb
slice "clock" { plane: xz }:
  | Cm:w | H:e 1 | Cb[lit=true] | . | BadSym |
build:
  insert "clock" { at: [0, 0, 0], rotate: 90cw }
notes:
  1 = { inventory: [stack("cobblestone", items)] } Delay items
`;
    const list = extractTokens(src);
    expect(list.length).toBeGreaterThan(20);
    for (let i = 1; i < list.length; i++) {
      expect(list[i]!.from).toBeGreaterThanOrEqual(list[i - 1]!.to);
    }

    expect(list.find((t) => t.text === "# Etho hopper clock")?.cls).toBe("title");
    expect(list.find((t) => t.text === "tier")?.cls).toBe("keyword");
    expect(list.find((t) => t.text === "delay-ticks")?.cls).toBe("variable");
    expect(list.find((t) => t.text === ">>")?.cls).toBe("operator");
    expect(list.find((t) => t.text === "round")?.cls).toBe("function");
    expect(list.find((t) => t.text === "hopper")?.cls).toBe("block");
    expect(list.find((t) => t.text === "Cm")?.cls).toBe("symbol");
    expect(list.find((t) => t.text === ":w")?.cls).toBe("state");
    expect(list.find((t) => t.text === "lit")?.cls).toBe("property");
    expect(list.find((t) => t.text === "true")?.cls).toBe("keyword");
    expect(list.find((t) => t.text === ".")?.cls).toBe("air");
    expect(list.find((t) => t.text === "BadSym")?.cls).toBe("unknown");
    expect(list.find((t) => t.text === "90cw")?.cls).toBe("number");
  });

  it("handles incomplete mid-typing lines gracefully without throwing", () => {
    const partial = `# WIP
legend:
  S = smooth_sto
slice "a" { plane:
  | S: | [lit= |
build:
  insert "unterminated
`;
    expect(() => extractTokens(partial)).not.toThrow();
    const list = extractTokens(partial);
    expect(list.find((t) => t.text === "smooth_sto")?.cls).toBe("unknown");
  });
});
