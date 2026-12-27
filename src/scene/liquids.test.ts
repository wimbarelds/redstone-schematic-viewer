import { describe, expect, it } from "vite-plus/test";
import type { Vec } from "../minecraft/blocks";
import { contentOf, cornerHeight, type Content } from "./liquids";

/** A stream along z between stone walls, from a source at z = 0. */
const stream =
  (levels: number[]) =>
  ([x, y, z]: Vec): Content => {
    if (y !== 0) return undefined;
    if (x !== 0 || z < 0) return "solid";
    return z < levels.length ? contentOf("water", { level: String(levels[z]) }) : undefined;
  };

describe("liquids", () => {
  it("knows how high water stands", () => {
    expect(contentOf("water", {})).toEqual({ liquid: "water", height: 8 / 9 });
    expect(contentOf("water", { level: "7" })).toEqual({ liquid: "water", height: 1 / 9 });
    expect(contentOf("glass", {})).toBe("solid");
    expect(contentOf("redstone_torch", {})).toBeUndefined();
  });

  it("lets the blocks of a stream meet at the same height, going down", () => {
    const at = stream([0, 1, 2, 3]);
    const starts = [0, 1, 2, 3].map((z) => cornerHeight(at, [0, 0, z], [0, 0]));
    const ends = [0, 1, 2, 3].map((z) => cornerHeight(at, [0, 0, z], [0, 1]));
    expect(starts.slice(1)).toEqual(ends.slice(0, 3));
    expect(starts[0]).toBeCloseTo(8 / 9);
    expect(starts[2]).toBeCloseTo((7 + 6) / 18);
    expect([...starts].sort((a, b) => b - a)).toEqual(starts);
    expect(ends[3]).toBeLessThan(starts[3]!);
  });

  it("reaches up to water that falls into it", () => {
    const at = ([x, y, z]: Vec): Content =>
      z === 0 && x === 0 && (y === 0 || y === 1)
        ? contentOf("water", { level: "8" })
        : at2(x, y, z);
    const at2 = (x: number, y: number, z: number) =>
      x === 0 && y === 0 && z === 1 ? contentOf("water", { level: "1" }) : undefined;
    expect(cornerHeight(at, [0, 0, 1], [0, 0])).toBe(1);
    expect(cornerHeight(at, [0, 0, 1], [0, 1])).toBeLessThan(0.5);
  });
});
