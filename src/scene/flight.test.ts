import { describe, expect, it } from "vite-plus/test";
import { directionOf } from "./flight";

describe("flying", () => {
  it("turns keys into a direction", () => {
    expect(directionOf(["KeyW"])).toEqual([0, 0, 1]);
    expect(directionOf(["KeyA", "Space"])).toEqual([-1, 1, 0]);
    expect(directionOf(["KeyW", "KeyS", "KeyQ"])).toEqual([0, 0, 0]);
  });

  it("is no faster diagonally or with two keys for the same direction", () => {
    const [right, , forward] = directionOf(["KeyW", "KeyD"]);
    expect(Math.hypot(right, forward)).toBeCloseTo(1);
    expect(directionOf(["KeyW", "ArrowUp"])).toEqual([0, 0, 1]);
  });
});
