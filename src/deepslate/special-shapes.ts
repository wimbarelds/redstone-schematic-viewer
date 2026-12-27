// The parts of blocks and items that the game has no model for.
import type { BlockModelElement } from "./block-model";

const CLOTH: BlockModelElement["faces"] = {
  north: { uv: [0.25, 0.25, 5.25, 10.25], texture: "#0", tintindex: 0 },
  east: { uv: [0, 0.25, 0.25, 10.25], texture: "#0", tintindex: 0 },
  south: { uv: [5.5, 0.25, 10.5, 10.25], texture: "#0", tintindex: 0 },
  west: { uv: [5.25, 0.25, 5.5, 10.25], texture: "#0", tintindex: 0 },
  up: { uv: [5.25, 0.25, 0.25, 0], texture: "#0", tintindex: 0 },
  down: { uv: [10.25, 0, 5.25, 0.25], texture: "#0", tintindex: 0 },
};

export const BANNER: BlockModelElement[] = [
  {
    from: [-2, -8, 6],
    to: [18, 32, 7],
    faces: CLOTH,
  },
  {
    from: [7, -12, 7],
    to: [9, 30, 9],
    faces: {
      north: { uv: [11.5, 0.5, 12, 11], texture: "#0" },
      east: { uv: [11, 0.5, 11.5, 11], texture: "#0" },
      south: { uv: [12.5, 0.5, 13, 11], texture: "#0" },
      west: { uv: [12, 0.5, 12.5, 11], texture: "#0" },
      up: { uv: [12, 0.5, 11.5, 0], texture: "#0" },
      down: { uv: [12.5, 0, 12, 0.5], texture: "#0" },
    },
  },
  {
    from: [-2, 30, 7],
    to: [18, 32, 9],
    faces: {
      north: { uv: [0.5, 11, 5.5, 11.5], texture: "#0" },
      east: { uv: [0, 11, 0.5, 11.5], texture: "#0" },
      south: { uv: [6, 11, 11, 11.5], texture: "#0" },
      west: { uv: [5.5, 11, 6, 11.5], texture: "#0" },
      up: { uv: [5.5, 11, 0.5, 10.5], texture: "#0" },
      down: { uv: [10.5, 10.5, 5.5, 11], texture: "#0" },
    },
  },
];

export const WALL_BANNER: BlockModelElement[] = [
  {
    from: [-2, -8, -1.5],
    to: [18, 32, -0.5],
    faces: CLOTH,
  },
  {
    from: [-2, 30, -3.5],
    to: [18, 32, -1.5],
    faces: {
      north: { uv: [0.5, 11, 5.5, 11.5], texture: "#0" },
      east: { uv: [0, 11, 0.5, 11.5], texture: "#0" },
      south: { uv: [6, 11, 11, 11.5], texture: "#0" },
      west: { uv: [5.5, 11, 6, 11.5], texture: "#0" },
      up: { uv: [5.5, 11, 0.5, 10.5], texture: "#0" },
      down: { uv: [10.5, 10.5, 5.5, 11], texture: "#0" },
    },
  },
];

export const SHIELD: BlockModelElement[] = [
  {
    from: [-6, -11, -2],
    to: [6, 11, -1],
    faces: {
      north: { uv: [3.5, 0.25, 6.5, 5.75], texture: "#0" },
      east: { uv: [3.25, 0.25, 3.5, 5.75], texture: "#0" },
      south: { uv: [0.25, 0.25, 3.25, 5.75], texture: "#0" },
      west: { uv: [0, 0.25, 0.25, 5.75], texture: "#0" },
      up: { uv: [0.25, 0, 3.25, 0.25], texture: "#0" },
      down: { uv: [3.25, 0, 6.25, 0.25], texture: "#0" },
    },
  },
];

export const CHEST: BlockModelElement[] = [
  {
    from: [1, 0, 1],
    to: [15, 10, 15],
    faces: {
      north: { uv: [10.5, 8.25, 14, 10.75], rotation: 180, texture: "#0" },
      east: { uv: [7, 8.25, 10.5, 10.75], rotation: 180, texture: "#0" },
      south: { uv: [3.5, 8.25, 7, 10.75], rotation: 180, texture: "#0" },
      west: { uv: [0, 8.25, 3.5, 10.75], rotation: 180, texture: "#0" },
      up: { uv: [7, 4.75, 10.5, 8.25], texture: "#0" },
      down: { uv: [3.5, 4.75, 7, 8.25], texture: "#0" },
    },
  },
  {
    from: [1, 10, 1],
    to: [15, 14, 15],
    faces: {
      north: { uv: [10.5, 3.75, 14, 4.75], rotation: 180, texture: "#0" },
      east: { uv: [7, 3.75, 10.5, 4.75], rotation: 180, texture: "#0" },
      south: { uv: [3.5, 3.75, 7, 4.75], rotation: 180, texture: "#0" },
      west: { uv: [0, 3.75, 3.5, 4.75], rotation: 180, texture: "#0" },
      up: { uv: [7, 0, 10.5, 3.5], texture: "#0" },
      down: { uv: [3.5, 0, 7, 3.5], texture: "#0" },
    },
  },
  {
    from: [7, 7, 0],
    to: [9, 11, 2],
    faces: {
      north: { uv: [0.25, 0.25, 0.75, 1.25], rotation: 180, texture: "#0" },
      east: { uv: [0, 0.25, 0.25, 1.25], rotation: 180, texture: "#0" },
      south: { uv: [1, 0.25, 1.5, 1.25], rotation: 180, texture: "#0" },
      west: { uv: [0.75, 0.25, 1, 1.25], rotation: 180, texture: "#0" },
      up: { uv: [0.25, 0, 0.75, 0.25], rotation: 180, texture: "#0" },
      down: { uv: [0.75, 0, 1.25, 0.25], rotation: 180, texture: "#0" },
    },
  },
];

export const DECORATED_POT: BlockModelElement[] = [
  {
    from: [1, 0, 1],
    to: [15, 16, 15],
    faces: {
      north: { uv: [1, 0, 15, 16], texture: "#0" },
      east: { uv: [1, 0, 15, 16], texture: "#0" },
      south: { uv: [1, 0, 15, 16], texture: "#0" },
      west: { uv: [1, 0, 15, 16], texture: "#0" },
      up: { uv: [0, 6.5, 7, 13.5], texture: "#1" },
      down: { uv: [7, 6.5, 14, 13.5], texture: "#1" },
    },
  },
  {
    from: [5, 16, 5],
    to: [11, 17, 11],
    faces: {
      north: { uv: [0, 5.5, 3, 6], texture: "#1" },
      east: { uv: [3, 5.5, 6, 6], texture: "#1" },
      south: { uv: [6, 5.5, 9, 6], texture: "#1" },
      west: { uv: [9, 5.5, 12, 6], texture: "#1" },
    },
  },
  {
    from: [4, 17, 4],
    to: [12, 20, 12],
    faces: {
      north: { uv: [0, 4, 4, 5.5], texture: "#1" },
      east: { uv: [4, 4, 8, 5.5], texture: "#1" },
      south: { uv: [8, 4, 12, 5.5], texture: "#1" },
      west: { uv: [12, 4, 16, 5.5], texture: "#1" },
      up: { uv: [4, 0, 8, 4], texture: "#1" },
      down: { uv: [8, 0, 12, 4], texture: "#1" },
    },
  },
];

/** Skulls and heads, of which the texture is `n` times as wide as it is high. */
export const head = (n: number): BlockModelElement[] => [
  {
    from: [4, 0, 4],
    to: [12, 8, 12],
    faces: {
      north: { uv: [6, 2 * n, 8, 4 * n], texture: "#0" },
      east: { uv: [2, 2 * n, 0, 4 * n], texture: "#0" },
      south: { uv: [2, 2 * n, 4, 4 * n], texture: "#0" },
      west: { uv: [6, 2 * n, 4, 4 * n], texture: "#0" },
      up: { uv: [2, 0, 4, 2 * n], texture: "#0" },
      down: { uv: [4, 0, 6, 2 * n], texture: "#0" },
    },
  },
];

export const DRAGON_HEAD: BlockModelElement[] = [
  {
    from: [2, 4, -16],
    to: [14, 9, 0],
    faces: {
      north: { uv: [12, 3.75, 12.75, 4.0625], texture: "#0" },
      east: { uv: [11, 3.75, 12, 4.0625], texture: "#0" },
      south: { uv: [13.75, 3.75, 14.5, 4.0625], texture: "#0" },
      west: { uv: [12.75, 3.75, 13.75, 4.0625], texture: "#0" },
      up: { uv: [12.75, 3.75, 12, 2.75], texture: "#0" },
      down: { uv: [13.5, 2.75, 12.75, 3.75], texture: "#0" },
    },
  },
  {
    from: [0, 0, -2],
    to: [16, 16, 14],
    faces: {
      north: { uv: [8, 2.875, 9, 3.875], texture: "#0" },
      east: { uv: [7, 2.875, 8, 3.875], texture: "#0" },
      south: { uv: [10, 2.875, 11, 3.875], texture: "#0" },
      west: { uv: [9, 2.875, 10, 3.875], texture: "#0" },
      up: { uv: [9, 2.875, 8, 1.875], texture: "#0" },
      down: { uv: [10, 1.875, 9, 2.875], texture: "#0" },
    },
  },
  {
    from: [2, 0, -16],
    to: [14, 4, 0],
    rotation: { angle: (-0.2 * 180) / Math.PI, axis: "x", origin: [8, 4, -2] },
    faces: {
      north: { uv: [12, 5.0625, 12.75, 5.3125], texture: "#0" },
      east: { uv: [11, 5.0625, 12, 5.3125], texture: "#0" },
      south: { uv: [13.75, 5.0625, 14.5, 5.3125], texture: "#0" },
      west: { uv: [12.75, 5.0625, 13.75, 5.3125], texture: "#0" },
      up: { uv: [12.75, 5.0625, 12, 4.0625], texture: "#0" },
      down: { uv: [13.5, 4.0625, 12.75, 5.0625], texture: "#0" },
    },
  },
  {
    from: [3, 16, 4],
    to: [5, 20, 10],
    faces: {
      north: { uv: [0.375, 0.375, 0.5, 0.625], texture: "#0" },
      east: { uv: [0, 0.375, 0.375, 0.625], texture: "#0" },
      south: { uv: [0.875, 0.375, 1, 0.625], texture: "#0" },
      west: { uv: [0.5, 0.375, 0.875, 0.625], texture: "#0" },
      up: { uv: [0.5, 0.375, 0.375, 0], texture: "#0" },
      down: { uv: [0.625, 0, 0.5, 0.375], texture: "#0" },
    },
  },
  {
    from: [11, 16, 4],
    to: [13, 20, 10],
    faces: {
      north: { uv: [0.375, 0.375, 0.5, 0.625], texture: "#0" },
      east: { uv: [0, 0.375, 0.375, 0.625], texture: "#0" },
      south: { uv: [0.875, 0.375, 1, 0.625], texture: "#0" },
      west: { uv: [0.5, 0.375, 0.875, 0.625], texture: "#0" },
      up: { uv: [0.5, 0.375, 0.375, 0], texture: "#0" },
      down: { uv: [0.625, 0, 0.5, 0.375], texture: "#0" },
    },
  },
  {
    from: [3, 9, -14],
    to: [5, 11, -10],
    faces: {
      north: { uv: [7.25, 0.25, 7.375, 0.375], texture: "#0" },
      east: { uv: [7, 0.25, 7.25, 0.375], texture: "#0" },
      south: { uv: [7.625, 0.25, 7.75, 0.375], texture: "#0" },
      west: { uv: [7.375, 0.25, 7.625, 0.375], texture: "#0" },
      up: { uv: [7.375, 0.25, 7.25, 0], texture: "#0" },
      down: { uv: [7.5, 0, 7.375, 0.25], texture: "#0" },
    },
  },
  {
    from: [11, 9, -14],
    to: [13, 11, -10],
    faces: {
      north: { uv: [7.25, 0.25, 7.375, 0.375], texture: "#0" },
      east: { uv: [7, 0.25, 7.25, 0.375], texture: "#0" },
      south: { uv: [7.625, 0.25, 7.75, 0.375], texture: "#0" },
      west: { uv: [7.375, 0.25, 7.625, 0.375], texture: "#0" },
      up: { uv: [7.375, 0.25, 7.25, 0], texture: "#0" },
      down: { uv: [7.5, 0, 7.375, 0.25], texture: "#0" },
    },
  },
];

export const PIGLIN_HEAD: BlockModelElement[] = [
  {
    from: [3, 0, 4],
    to: [13, 8, 12],
    faces: {
      north: { uv: [6.5, 2, 9, 4], texture: "#0" },
      east: { uv: [2, 2, 0, 4], texture: "#0" },
      south: { uv: [2, 2, 4.5, 4], texture: "#0" },
      west: { uv: [6.5, 2, 4.5, 4], texture: "#0" },
      up: { uv: [2, 0, 4.5, 2], texture: "#0" },
      down: { uv: [4.5, 0, 7, 2], texture: "#0" },
    },
  },
  {
    from: [6, 0, 12],
    to: [10, 4, 13],
    faces: {
      north: { uv: [9.25, 0.5, 10.25, 1.5], texture: "#0" },
      east: { uv: [7.75, 0.5, 8, 1.5], texture: "#0" },
      south: { uv: [8, 0.5, 9, 1.5], texture: "#0" },
      west: { uv: [9, 0.5, 9.25, 1.5], texture: "#0" },
      up: { uv: [8, 0.25, 9, 0.5], texture: "#0" },
      down: { uv: [9, 0.25, 10, 0.5], texture: "#0" },
    },
  },
  {
    from: [5, 0, 12],
    to: [6, 2, 13],
    faces: {
      north: { uv: [1.25, 0.25, 1.5, 0.75], texture: "#0" },
      east: { uv: [0.5, 0.25, 0.75, 0.75], texture: "#0" },
      south: { uv: [0.75, 0.25, 1, 0.75], texture: "#0" },
      west: { uv: [1, 0.25, 1.25, 0.75], texture: "#0" },
      up: { uv: [0.75, 0, 1, 0.25], texture: "#0" },
      down: { uv: [1, 0, 1.25, 0.25], texture: "#0" },
    },
  },
  {
    from: [10, 0, 12],
    to: [11, 2, 13],
    faces: {
      north: { uv: [1.25, 1.25, 1.5, 1.75], texture: "#0" },
      east: { uv: [0.5, 1.25, 0.75, 1.75], texture: "#0" },
      south: { uv: [0.75, 1.25, 1, 1.75], texture: "#0" },
      west: { uv: [1, 1.25, 1.25, 1.75], texture: "#0" },
      up: { uv: [0.75, 1, 1, 1.25], texture: "#0" },
      down: { uv: [1, 1, 1.25, 1.25], texture: "#0" },
    },
  },
  {
    from: [2.5, 1.5, 6],
    to: [3.5, 6.5, 10],
    rotation: { angle: -30, axis: "z", origin: [3, 7, 8] },
    faces: {
      north: { uv: [12, 2.5, 12.25, 3.75], texture: "#0" },
      east: { uv: [9.75, 2.5, 10.75, 3.75], texture: "#0" },
      south: { uv: [10.75, 2.5, 11, 3.75], texture: "#0" },
      west: { uv: [11, 2.5, 12, 3.75], texture: "#0" },
      up: { uv: [10.75, 1.5, 11, 2.5], texture: "#0" },
      down: { uv: [11, 1.5, 11.25, 2.5], texture: "#0" },
    },
  },
  {
    from: [12.5, 1.5, 6],
    to: [13.5, 6.5, 10],
    rotation: { angle: 30, axis: "z", origin: [13, 7, 8] },
    faces: {
      north: { uv: [15.25, 2.5, 15, 3.75], texture: "#0" },
      east: { uv: [15, 2.5, 14, 3.75], texture: "#0" },
      south: { uv: [14, 2.5, 13.75, 3.75], texture: "#0" },
      west: { uv: [13.75, 2.5, 12.75, 3.75], texture: "#0" },
      up: { uv: [14, 1.5, 13.75, 2.5], texture: "#0" },
      down: { uv: [14.25, 1.5, 14, 2.5], texture: "#0" },
    },
  },
];

export const CONDUIT: BlockModelElement[] = [
  {
    from: [5, 5, 5],
    to: [11, 11, 11],
    faces: {
      north: { uv: [3, 6, 6, 12], texture: "#0" },
      east: { uv: [0, 6, 3, 12], texture: "#0" },
      south: { uv: [9, 6, 12, 12], texture: "#0" },
      west: { uv: [6, 6, 9, 12], texture: "#0" },
      up: { uv: [6, 6, 3, 0], texture: "#0" },
      down: { uv: [9, 0, 6, 6], texture: "#0" },
    },
  },
];

export const SHULKER_BOX: BlockModelElement[] = [
  {
    from: [0, 0, 0],
    to: [16, 8, 16],
    faces: {
      north: { uv: [4, 11, 8, 13], texture: "#0" },
      east: { uv: [0, 11, 4, 13], texture: "#0" },
      south: { uv: [12, 11, 16, 13], texture: "#0" },
      west: { uv: [8, 11, 12, 13], texture: "#0" },
      up: { uv: [8, 11, 4, 7], texture: "#0" },
      down: { uv: [12, 7, 8, 11], texture: "#0" },
    },
  },
  {
    from: [0, 4, 0],
    to: [16, 16, 16],
    faces: {
      north: { uv: [4, 4, 8, 7], texture: "#0" },
      east: { uv: [0, 4, 4, 7], texture: "#0" },
      south: { uv: [12, 4, 16, 7], texture: "#0" },
      west: { uv: [8, 4, 12, 7], texture: "#0" },
      up: { uv: [8, 4, 4, 0], texture: "#0" },
      down: { uv: [12, 0, 8, 4], texture: "#0" },
    },
  },
];

export const BELL: BlockModelElement[] = [
  {
    from: [5, 3, 5],
    to: [11, 10, 11],
    faces: {
      north: { uv: [3, 3, 6, 6.5], texture: "#0" },
      east: { uv: [0, 3, 3, 6.5], texture: "#0" },
      south: { uv: [9, 3, 12, 6.5], texture: "#0" },
      west: { uv: [6, 3, 9, 6.5], texture: "#0" },
      up: { uv: [6, 3, 3, 0], texture: "#0" },
      down: { uv: [9, 0, 6, 3], texture: "#0" },
    },
  },
  {
    from: [4, 10, 4],
    to: [12, 12, 12],
    faces: {
      north: { uv: [4, 10.5, 8, 11.5], texture: "#0" },
      east: { uv: [0, 10.5, 4, 11.5], texture: "#0" },
      south: { uv: [12, 10.5, 16, 11.5], texture: "#0" },
      west: { uv: [8, 10.5, 12, 11.5], texture: "#0" },
      up: { uv: [8, 10.5, 4, 6.5], texture: "#0" },
      down: { uv: [12, 6.5, 8, 10.5], texture: "#0" },
    },
  },
];

export const GOLEM_HEAD: BlockModelElement[] = [
  {
    // head
    from: [4, 11, 3],
    to: [12, 16, 13],
    faces: {
      east: { uv: [0, 2.5, 2.5, 3.75], texture: "#0" },
      north: { uv: [2.5, 2.5, 4.5, 3.75], texture: "#0" },
      west: { uv: [4.5, 2.5, 6.5, 3.75], texture: "#0" },
      south: { uv: [7, 2.5, 9, 3.75], texture: "#0" },
      up: { uv: [2.5, 0, 4.5, 2.5], rotation: 180, texture: "#0" },
      down: { uv: [4.5, 0, 6.5, 2.5], rotation: 180, texture: "#0" },
    },
  },
  {
    // nose
    from: [7, 10, 2],
    to: [9, 13, 4],
    faces: {
      east: { uv: [14, 0.5, 14.5, 1.25], texture: "#0" },
      north: { uv: [14.5, 0.5, 15, 1.25], texture: "#0" },
      west: { uv: [15, 0.5, 15.5, 1.25], texture: "#0" },
      south: { uv: [15.5, 0.5, 16, 1.25], texture: "#0" },
      up: { uv: [14.5, 0, 15, 0.5], rotation: 180, texture: "#0" },
      down: { uv: [15, 0, 15.5, 0.5], rotation: 180, texture: "#0" },
    },
  },
  {
    //antenna post
    from: [7, 16, 7],
    to: [9, 20, 9],
    faces: {
      east: { uv: [9.25, 2.5, 9.75, 3.5], texture: "#0" },
      north: { uv: [9.75, 2.5, 10.25, 3.5], texture: "#0" },
      west: { uv: [10.25, 2.5, 10.75, 3.5], texture: "#0" },
      south: { uv: [10.75, 2.5, 11.25, 3.5], texture: "#0" },
      up: { uv: [9.75, 2, 10.25, 2.5], texture: "#0" },
      down: { uv: [10.25, 2, 10.75, 2.5], texture: "#0" },
    },
  },
  {
    // antenna cube
    from: [6, 20, 6],
    to: [10, 24, 10],
    faces: {
      east: { uv: [9.25, 1, 10.25, 2.0], texture: "#0" },
      north: { uv: [10.25, 1, 11.25, 2.0], texture: "#0" },
      west: { uv: [11.25, 1, 12.25, 2.0], texture: "#0" },
      south: { uv: [12.25, 1, 13.25, 2.0], texture: "#0" },
      up: { uv: [10.25, 0, 11.25, 1], rotation: 180, texture: "#0" },
      down: { uv: [11.25, 0, 12.25, 1], rotation: 180, texture: "#0" },
    },
  },
];

export const GOLEM_BODY: BlockModelElement[] = [
  {
    from: [4, 5, 5],
    to: [12, 11, 11],
    faces: {
      east: { uv: [0, 5.25, 1.5, 6.75], texture: "#0" },
      north: { uv: [1.5, 5.25, 3.5, 6.75], texture: "#0" },
      west: { uv: [3.5, 5.25, 5, 6.75], texture: "#0" },
      south: { uv: [5, 5.25, 7, 6.75], texture: "#0" },
      up: { uv: [1.5, 3.75, 3.5, 5.25], texture: "#0" },
      down: { uv: [3.5, 3.75, 5.5, 5.25], texture: "#0" },
    },
  },
];

export const GOLEM_RIGHT_ARM: BlockModelElement[] = [
  {
    from: [12, 2, 6],
    to: [15, 12, 10],
    faces: {
      east: { uv: [9, 5, 10, 7.5], texture: "#0" },
      north: { uv: [10, 5, 10.75, 7.5], texture: "#0" },
      west: { uv: [10.75, 5, 11.75, 7.5], texture: "#0" },
      south: { uv: [11.75, 5, 12.5, 7.5], texture: "#0" },
      up: { uv: [10, 4, 10.75, 5], rotation: 180, texture: "#0" },
      down: { uv: [10.75, 4, 11.5, 5], rotation: 180, texture: "#0" },
    },
  },
];

export const GOLEM_LEFT_ARM: BlockModelElement[] = [
  {
    from: [1, 2, 6],
    to: [4, 12, 10],
    faces: {
      east: { uv: [12.5, 5, 13.5, 7.5], texture: "#0" },
      north: { uv: [13.5, 5, 14.25, 7.5], texture: "#0" },
      west: { uv: [14.25, 5, 15.25, 7.5], texture: "#0" },
      south: { uv: [15.25, 5, 16, 7.5], texture: "#0" },
      up: { uv: [13.5, 4, 14.25, 5], rotation: 180, texture: "#0" },
      down: { uv: [14.25, 4, 15, 5], rotation: 180, texture: "#0" },
    },
  },
];

export const GOLEM_RIGHT_LEG: BlockModelElement[] = [
  {
    from: [8, 0, 6],
    to: [12, 5, 10],
    faces: {
      east: { uv: [0, 7.75, 1, 9.0], texture: "#0" },
      north: { uv: [1, 7.75, 2, 9.0], texture: "#0" },
      west: { uv: [2, 7.75, 3, 9.0], texture: "#0" },
      south: { uv: [3, 7.75, 4, 9.0], texture: "#0" },
      up: { uv: [1, 6.75, 2, 7.75], texture: "#0" },
      down: { uv: [2, 6.75, 3, 7.75], texture: "#0" },
    },
  },
];

export const GOLEM_LEFT_LEG: BlockModelElement[] = [
  {
    from: [4, 0, 6],
    to: [8, 5, 10],
    faces: {
      east: { uv: [4, 7.75, 5, 9.0], texture: "#0" },
      north: { uv: [5, 7.75, 6, 9.0], texture: "#0" },
      west: { uv: [6, 7.75, 7, 9.0], texture: "#0" },
      south: { uv: [7, 7.75, 8, 9.0], texture: "#0" },
      up: { uv: [5, 6.75, 6, 7.75], texture: "#0" },
      down: { uv: [6, 6.75, 7, 7.75], texture: "#0" },
    },
  },
];

export const GOLEM_SITTING_BODY: BlockModelElement[] = [
  {
    // neck
    from: [5, 6, 6],
    to: [11, 7, 12],
    faces: {
      east: { uv: [0.75, 6.25, 2.25, 6.5], texture: "#0" },
      north: { uv: [2.25, 6.25, 3.75, 6.5], texture: "#0" },
      west: { uv: [3.75, 6.25, 5.25, 6.5], texture: "#0" },
      south: { uv: [5.25, 6.25, 6.75, 6.5], texture: "#0" },
      up: { uv: [2.25, 4.75, 3.75, 6.25], texture: "#0" },
      down: { uv: [3.75, 4.75, 5.25, 6.25], texture: "#0" },
    },
  },
  {
    // front plate
    from: [4, 1, 4],
    to: [12, 7, 7],
    faces: {
      east: { uv: [0.75, 5.25, 1.5, 6.75], rotation: 180, texture: "#0" },
      north: { uv: [1.5, 5.25, 3.5, 6.75], rotation: 180, texture: "#0" },
      west: { uv: [3.5, 5.25, 4.25, 6.75], rotation: 180, texture: "#0" },
      south: { uv: [4.25, 5.25, 6.25, 6.75], rotation: 180, texture: "#0" },
      up: { uv: [1.5, 4.5, 3.5, 5.25], rotation: 180, texture: "#0" },
      down: { uv: [3.5, 4.75, 5.5, 5.5], rotation: 180, texture: "#0" },
    },
  },
];
