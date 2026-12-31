import { vec3 } from "gl-matrix";
import { describe, expect, it } from "vite-plus/test";
import type { Vec } from "../minecraft/blocks";
import { seesAll, turnAround, viewOf, zoomTo, type Orbit } from "./orbit";

const orbit: Orbit = { yaw: 0.45, pitch: 0.4, pivot: [22, 40, 22], distance: 88, pan: [3, -2] };
const CORNERS: Vec[] = [
  [0, 0, 0],
  [45, 0, 0],
  [0, 80, 45],
];

const before = (of: Orbit, point: Vec) =>
  [...vec3.transformMat4(vec3.create(), point, viewOf(of))] as Vec;
/** Where a point is on screen. */
const onScreen = (of: Orbit, point: Vec) => {
  const [right, up, back] = before(of, point);
  return [right / -back, up / -back] as [number, number];
};
const expectSame = (found: number[], expected: number[]) =>
  found.forEach((v, i) => expect(v).toBeCloseTo(expected[i]!, 3));

describe("the camera", () => {
  it("does not move when it gets another point to turn around", () => {
    const next = turnAround(orbit, [18, 5, 20]);
    for (const corner of CORNERS) expectSame(before(next, corner), before(orbit, corner));
  });

  it("keeps the point that it turns around in the same place", () => {
    const sorter: Vec = [18, 5, 20];
    const next = turnAround(orbit, sorter);
    expectSame(onScreen({ ...next, yaw: 2, pitch: -0.3 }, sorter), onScreen(orbit, sorter));
  });

  it("zooms to what is pointed at", () => {
    const sorter: Vec = [18, 5, 20];
    const next = turnAround(orbit, sorter);
    const near = zoomTo(next, 2, onScreen(orbit, sorter));
    expectSame(onScreen(near, sorter), onScreen(orbit, sorter));
    expect(-before(near, sorter)[2]).toBeCloseTo(2);
    // And back out the same way.
    const back = zoomTo(near, next.distance, onScreen(orbit, sorter));
    for (const corner of CORNERS) expectSame(before(back, corner), before(orbit, corner));
  });

  it("knows whether all of a tower is in view", () => {
    const middle: Vec = [22.5, 40, 22.5];
    const sees = (of: Partial<Orbit>) =>
      seesAll({ ...orbit, pivot: middle, pan: [0, 0], ...of }, middle, [45, 80, 45], [1.4, 0.7]);
    expect(sees({ distance: 105 })).toBe(true);
    expect(sees({ distance: 60 })).toBe(false);
    expect(sees({ distance: 105, pan: [0, 35] })).toBe(false);
    // From right below, its middle is behind what is at the bottom.
    expect(sees({ distance: 60, pitch: -Math.PI / 2 })).toBe(false);
    // And from inside of it, most of it is behind the camera.
    expect(sees({ distance: 5 })).toBe(false);
  });
});
