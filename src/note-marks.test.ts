import { describe, expect, it } from "vite-plus/test";
import { facesOf, hitBox, hitSide, isCovered, noteColour, type Box } from "./note-marks";

const cube = (x: number): Box => [
  [x, 0, 0],
  [x + 1, 1, 1],
];

describe("note marks", () => {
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
