// The camera that turns around a point, and zooms to what the pointer is on.
import { mat4, vec3 } from "gl-matrix";
import type { Vec } from "../minecraft/blocks";

export interface Orbit {
  yaw: number;
  pitch: number;
  /** The point that it turns around. */
  pivot: Vec;
  /** How far in front of the camera that point is, and how far to the right and up. */
  distance: number;
  pan: [right: number, up: number];
}

/** From places in the scene to places in front of the camera, which looks along -z. */
export function viewOf({ yaw, pitch, pivot, distance, pan }: Orbit): mat4 {
  const view = mat4.fromTranslation(mat4.create(), [pan[0], pan[1], -distance]);
  mat4.rotateX(view, view, pitch);
  mat4.rotateY(view, view, yaw);
  return mat4.translate(view, view, pivot.map((v) => -v) as Vec);
}

/** Has the camera turn around another point from now on, while everything stays where it is on screen. */
export function turnAround(orbit: Orbit, pivot: Vec): Orbit {
  const [right, up, back] = vec3.transformMat4(vec3.create(), pivot, viewOf(orbit));
  return { ...orbit, pivot, distance: -back, pan: [right, up] };
}

/**
 * Whether a box with this middle and size is all in view, for a camera that sees this far to the right and up for each
 * block away from it.
 */
export function seesAll(orbit: Orbit, middle: Vec, size: Vec, [right, up]: [number, number]) {
  const view = viewOf(orbit);
  return Array.from({ length: 8 }, (_, nr) =>
    middle.map((v, axis) => v + (nr & (1 << axis) ? 0.5 : -0.5) * size[axis]!),
  ).every((corner) => {
    const [x, y, z] = vec3.transformMat4(vec3.create(), corner as Vec, view);
    return Math.abs(x) <= -z * right && Math.abs(y) <= -z * up;
  });
}

/**
 * Brings the point that it turns around to another distance. What is that far away stays in the same place on screen
 * at `aim`: how far to the right and up that is, for each block away from the camera.
 */
export function zoomTo(orbit: Orbit, distance: number, aim: [number, number]): Orbit {
  const closer = distance - orbit.distance;
  const pan: Orbit["pan"] = [orbit.pan[0] + aim[0] * closer, orbit.pan[1] + aim[1] * closer];
  return { ...orbit, distance, pan };
}
