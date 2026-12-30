import { describe, expect, it } from "vite-plus/test";
import type { Vec } from "../minecraft/blocks";
import { takeApart } from "./take-apart";

const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);
/** All places from one corner up to another. */
const box = ([a, b, c]: Vec, [d, e, f]: Vec) =>
  range(a, d).flatMap((x) => range(b, e).flatMap((y) => range(c, f).map((z): Vec => [x, y, z])));

/** The most room between two parts along any axis, which is below 0 when they are in each other. */
function gapsOf(places: Vec[][], kinds = places.map((_, i) => `part ${i}`)) {
  const ways = takeApart(places, kinds);
  const ends = places.map((all, i) =>
    [0, 1, 2].map((axis) => {
      const values = all.map((place) => place[axis]! + ways[i]![axis]!);
      return [Math.min(...values), Math.max(...values) + 1] as const;
    }),
  );
  return ends.flatMap((one, i) =>
    ends
      .slice(i + 1)
      .map((other) =>
        Math.max(
          ...one.map(([low, high], axis) =>
            Math.max(other[axis]![0] - high, low - other[axis]![1]),
          ),
        ),
      ),
  );
}

describe("taking a scene apart", () => {
  const floor = box([0, 0, 0], [9, 1, 9]);
  const shaft = box([3, 1, 3], [6, 9, 6]);
  const ring = box([2, 4, 2], [7, 5, 7]).filter(([x, , z]) => x < 3 || x > 5 || z < 3 || z > 5);

  it("makes room between all parts, also when they have the same middle", () => {
    for (const gap of gapsOf([floor, shaft, ring])) expect(gap).toBeGreaterThanOrEqual(1);
    const cube = box([0, 0, 0], [5, 5, 5]);
    const inside = box([1, 1, 1], [4, 4, 4]);
    const shell = cube.filter((place) => place.some((n) => n === 0 || n === 4));
    expect(gapsOf([shell, inside])[0]).toBeGreaterThanOrEqual(1);
  });

  it("takes something off the side that it is on", () => {
    const [low, high] = takeApart([floor, shaft], ["floor", "shaft"]);
    expect(high![1]).toBeGreaterThan(low![1]);
    expect([high![0], high![2]]).toEqual([low![0], low![2]]);
  });

  it("takes a ring off along what it is around", () => {
    const [one, other] = takeApart([shaft, ring], ["shaft", "ring"]);
    expect(one![1]).not.toBe(other![1]);
    expect([one![0], one![2]]).toEqual([other![0], other![2]]);
  });

  it("spreads copies in a row evenly and keeps them in line", () => {
    const lanes = range(0, 5).map((x) => box([x, 0, 0], [x + 1, 2, 12]));
    const ways = takeApart(
      lanes,
      lanes.map(() => "lane"),
    );
    const steps = ways.slice(1).map((way, i) => way[0] - ways[i]![0]);
    for (const step of steps) expect(step).toBeCloseTo(steps[0]!);
    expect(steps[0]).toBeGreaterThanOrEqual(1);
    expect(new Set(ways.map(([, y, z]) => `${y} ${z}`)).size).toBe(1);
  });

  it("keeps the layers of a shaft together where floors come off its side", () => {
    const layers = range(0, 12).map((y) => box([4, y, 4], [6, y + 1, 6]));
    const floors = [0, 4, 8].map((y) => box([0, y, 0], [4, y + 3, 10]));
    const kinds = [...layers.map(() => "layer"), ...floors.map(() => "floor")];
    const heights = takeApart([...layers, ...floors], kinds).map(([, y]) => y);
    const steps = heights.slice(1, 12).map((y, i) => y - heights[i]!);
    for (const step of steps) expect(step).toBeCloseTo(steps[0]!);
  });

  it("leaves the middle of all of it where it is", () => {
    const places = [floor, shaft, ring];
    const ways = takeApart(places, ["floor", "shaft", "ring"]);
    for (const axis of [0, 1, 2]) {
      const middle = (values: number[]) => (Math.min(...values) + Math.max(...values)) / 2;
      const before = middle(places.flat().map((place) => place[axis]!));
      const now = middle(places.flatMap((all, i) => all.map((p) => p[axis]! + ways[i]![axis]!)));
      expect(now).toBeCloseTo(before);
    }
  });
});
