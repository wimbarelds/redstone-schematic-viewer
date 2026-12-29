import { describe, expect, it } from "vite-plus/test";
import { hitboxOf } from "./hitboxes";

const heights = (id: string, properties: Record<string, string> = {}) =>
  hitboxOf({ id, pos: [2, 5, 3], properties })?.map(([, y]) => y);

describe("hitboxes", () => {
  it("gives a sheep the size that it has in game", () => {
    const [low, high] = hitboxOf({ id: "lime_sheep", pos: [2, 5, 3], properties: {} })!;
    expect(low[0]).toBeCloseTo(2.05);
    expect(high[0]).toBeCloseTo(2.95);
    expect(high[1]).toBeCloseTo(6.3);
  });

  it("lifts a frog onto the trapdoor that shares its cell", () => {
    expect(heights("warm_frog", { lift: "0" })).toEqual([5, 5.5]);
    expect(heights("warm_frog", { lift: "3" })).toEqual([5.1875, 5.6875]);
  });

  it("moves a passenger to its seat", () => {
    const seat = { lift: "-8.2", east: "3.2", south: "0" };
    const [low, high] = hitboxOf({ id: "zombie", pos: [2, 5, 3], properties: seat })!;
    expect((low[0] + high[0]) / 2).toBeCloseTo(2.7);
    expect(low[1]).toBeCloseTo(4.4875);
  });

  it("lifts a minecart to its rail", () => {
    expect(heights("chest_minecart", { rail: "none" })![0]).toBe(5);
    expect(heights("minecart", { rail: "rail", shape: "east_west" })![0]).toBe(5.0625);
    expect(heights("minecart", { rail: "rail", shape: "ascending_east" })![0]).toBe(5.5625);
  });

  it("leaves blocks alone", () => {
    expect(heights("stone")).toBeUndefined();
  });
});
