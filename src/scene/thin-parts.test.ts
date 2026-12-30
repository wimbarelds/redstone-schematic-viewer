import { expect, test } from "vite-plus/test";
import { Quad, type Position } from "../deepslate/quad";
import { lighten, stripsFor, type Facing } from "./thin-parts";

const front: Facing = { right: [1, 0, 0], up: [0, 1, 0], back: [0, 0, 1] };
const top: Facing = { right: [1, 0, 0], up: [0, 0, -1], back: [0, 1, 0] };
const quad = (...corners: Position[]) =>
  new Quad(
    corners.map((pos) => ({ pos, texture: [0, 0] })),
    [1, 1, 1],
    [0, 0, 1, 1],
  );
const ink = () => ({ colour: [1, 0, 0] as Position, filled: 1 });
const across = (corners: number[][], axis: number) => {
  const all = corners.map((corner) => corner[axis]);
  return [Math.min(...all), Math.max(...all)];
};

/** Something flat on the ground, such as dust. */
const flat = quad([0, 0.01, 1], [1, 0.01, 1], [1, 0.01, 0], [0, 0.01, 0]);

test("gives what lies flat a strip on the ground, from its side only", () => {
  const strips = stripsFor([flat], front, ink);
  expect(strips).toHaveLength(1);
  expect(across(strips[0].corners, 0)).toEqual([0, 1]);
  const [low, high] = across(strips[0].corners, 1);
  expect(low).toBeCloseTo(0.01);
  expect(high - low).toBeCloseTo(2 / 16);
  expect(stripsFor([flat], top, ink)).toEqual([]);
});

test("grows a strip away from the wall that it is on", () => {
  const wall = quad([0.99, 0, 0], [0.99, 1, 0], [0.99, 1, 1], [0.99, 0, 1]);
  const [strip] = stripsFor([wall], front, ink);
  const [low, high] = across(strip.corners, 0);
  expect(high).toBeCloseTo(0.99);
  expect(high - low).toBeCloseTo(2 / 16);
});

test("leaves blocks alone that are thick enough", () => {
  const side = quad([0, 0, 1], [1, 0, 1], [1, 0.5, 1], [0, 0.5, 1]);
  expect(stripsFor([side, flat], front, ink)).toEqual([]);
  expect(stripsFor([], front, ink)).toEqual([]);
});

test("makes dark colours lighter, and keeps the light ones", () => {
  expect(lighten([1, 0.5, 0])).toEqual([1, 0.5, 0]);
  const [red, green] = lighten([0.2, 0.1, 0]);
  expect(red).toBeGreaterThan(0.4);
  expect(red / green).toBeCloseTo(2);
});
