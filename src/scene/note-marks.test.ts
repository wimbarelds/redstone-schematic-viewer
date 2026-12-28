import { describe, expect, it } from "vite-plus/test";
import {
  createCover,
  facesOf,
  hitBox,
  hitSide,
  isCovered,
  notesToMark,
  noteColour,
  type Box,
} from "./note-marks";
import type { Vec } from "../minecraft/blocks";

const cube = (x: number): Box => [
  [x, 0, 0],
  [x + 1, 1, 1],
];

describe("note marks", () => {
  it("marks notes with words, and one with only an inventory while it is pointed at", () => {
    const texts: Record<number, string> = { 1: "Input", 2: "" };
    const textOf = (n: number) => texts[n];
    const mark = (all: boolean, pointed: number[]) =>
      notesToMark([1, 2, 3], { textOf, all, pointed });
    // Nothing describes 3, which is a mistake to see.
    expect(mark(true, [])).toEqual([1, 3]);
    expect(mark(false, [])).toEqual([]);
    expect(mark(false, [2])).toEqual([2]);
  });

  it("gives notes that follow each other different colours", () => {
    expect(new Set([1, 2, 3, 4, 5, 6, 7, 8].map(noteColour)).size).toBe(8);
    for (const odd of [0, 9, 1000]) expect(noteColour(odd)).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("sees a side of a block, unless another block is in front of it", () => {
    const side = facesOf(cube(0)).find(({ axis, sign }) => axis === 0 && sign > 0)!;
    expect(side.centre).toEqual([1, 0.5, 0.5]);
    expect(isCovered([5, 0.5, 0.5], side.centre, [cube(0)])).toBe(false);
    expect(isCovered([5, 0.5, 0.5], side.centre, [cube(0), cube(2)])).toBe(true);
    // Behind the block it is on, and blocks behind the eye.
    expect(isCovered([-5, 0.5, 0.5], side.centre, [cube(0)])).toBe(true);
    expect(isCovered([5, 0.5, 0.5], side.centre, [cube(6)])).toBe(false);
  });

  it("finds the same blocks in the way when it only looks along the line", () => {
    // Numbers that look random, but are the same every time.
    let seed = 1;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const whole = (below: number) => Math.floor(random() * below);
    const boxes = Array.from({ length: 150 }, (): Box => {
      const at = [whole(12) - 3, whole(9), whole(12)];
      const [low, high] = [random() * 0.4, 0.6 + random() * 0.4];
      const full = random() < 0.6;
      return [
        at.map((v) => v + (full ? 0 : low)) as Vec,
        at.map((v) => v + (full ? 1 : high)) as Vec,
      ];
    });
    const covers = createCover(boxes);
    const counts = [0, 0];
    for (let i = 0; i < 4000; i++) {
      // Half of the lines run between corners of cells, or straight along an axis.
      const point = () =>
        (i % 2
          ? [0, 0, 0].map(() => random() * 40 - 15)
          : [whole(16) - 5, whole(12) - 2, whole(16) - 3]) as Vec;
      const from = point();
      const to = i % 4 ? point() : ([from[0], from[1], from[2] + 9] as Vec);
      if (from.join() === to.join()) continue;
      const expected = isCovered(from, to, boxes);
      counts[Number(expected)]++;
      expect(covers(from, to), [from, to].join(" to ")).toBe(expected);
    }
    expect(Math.min(...counts)).toBeGreaterThan(500);
    expect(createCover([])([0, 0, 0], [1, 1, 1])).toBe(false);
  });

  it("finds where a ray meets a box or a side of a model", () => {
    expect(hitBox([-2, 0.5, 0.5], [1, 0, 0], cube(0))).toBe(2);
    expect(hitBox([-2, 1.5, 0.5], [1, 0, 0], cube(0))).toBeUndefined();
    expect(hitBox([3, 0.5, 0.5], [1, 0, 0], cube(0))).toBeUndefined();
    const { corners } = facesOf(cube(0))[0];
    for (const z of [0.2, 0.8]) expect(hitSide([-2, 0.4, z], [1, 0, 0], corners)).toBe(2);
    expect(hitSide([-2, 0.4, 1.2], [1, 0, 0], corners)).toBeUndefined();
    expect(hitSide([2, 0.4, 0.5], [1, 0, 0], corners)).toBeUndefined();
  });
});
