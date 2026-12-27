import type { Frame } from "../../minecraft/models/frames";
import type { Cell, Dir } from "../cell";
import { isChest } from "../cell";
import type { SignedAxis } from "../ast";
import { HORIZONTAL, keyOf, type Vec, type Volume, type VolumeCell } from "./types";

const CW: Record<Dir, Dir> = { n: "e", e: "s", s: "w", w: "n", u: "u", d: "d" };
const FLIP_X_DIR: Record<Dir, Dir> = { n: "n", s: "s", e: "w", w: "e", u: "u", d: "d" };
const FLIP_Z_DIR: Record<Dir, Dir> = { n: "s", s: "n", e: "e", w: "w", u: "u", d: "d" };

function transformDir(dir: Dir | "", fn: (d: Dir) => Dir): Dir | "" {
  return dir ? fn(dir) : "";
}

const PROP_DIRS: Record<string, Dir> = {
  north: "n",
  east: "e",
  south: "s",
  west: "w",
  up: "u",
  down: "d",
};
const DIR_PROPS = Object.fromEntries(
  Object.entries(PROP_DIRS).map(([name, dir]) => [dir, name]),
) as Record<Dir, string>;

/** A rail's `shape` names its two ends, north or south first for a curve, or the way it climbs. */
function turnRailShape(shape: string, turn: (name: string) => string): string {
  const ends = shape.split("_");
  if (ends[0] === "ascending") return `ascending_${turn(ends[1])}`;
  const [a, b] = ends.map(turn);
  const northSouth = (d: string) => d === "north" || d === "south";
  if (northSouth(a) && northSouth(b)) return "north_south";
  if (!northSouth(a) && !northSouth(b)) return "east_west";
  return northSouth(a) ? `${a}_${b}` : `${b}_${a}`;
}

const RAIL_SHAPE =
  /^(ascending_(north|east|south|west)|(north|east|south|west)_(north|east|south|west))$/;

/** Turns the raw block states that name directions along with the block. */
function transformRawProps(
  props: Record<string, string>,
  fn: (d: Dir) => Dir,
): Record<string, string> {
  const turn = (name: string) =>
    Object.hasOwn(PROP_DIRS, name) ? DIR_PROPS[fn(PROP_DIRS[name])] : name;
  return Object.fromEntries(
    Object.entries(props).map(([key, value]) => {
      if (key === "facing") return [key, turn(value)];
      // A crafter's or jigsaw's two directions, such as "east_up".
      if (key === "orientation") return [key, value.split("_").map(turn).join("_")];
      // Stairs have a `shape` too, but theirs names no direction.
      if (key === "shape" && RAIL_SHAPE.test(value)) return [key, turnRailShape(value, turn)];
      if (key === "axis" && (value === "x" || value === "z")) {
        const turned = fn(value === "x" ? "e" : "s");
        return [key, turned === "e" || turned === "w" ? "x" : "z"];
      }
      return [turn(key), value];
    }),
  );
}

function transformCellDirs(cell: Cell, fn: (d: Dir) => Dir): Cell {
  let dir = transformDir(cell.dir, fn);
  let setting = cell.setting;

  // Curved rail: "ne", "nw", "se", "sw" -> transform both endpoints, canonicalize n/s first.
  if (
    cell.id === "rail" &&
    (cell.dir === "n" || cell.dir === "s") &&
    (cell.setting === "e" || cell.setting === "w")
  ) {
    const a = fn(cell.dir);
    const b = fn(cell.setting as Dir);
    if (a === "n" || a === "s") {
      dir = a;
      setting = b;
    } else {
      dir = b;
      setting = a;
    }
  } else if (isChest(cell.id) && cell.setting && HORIZONTAL.includes(cell.setting)) {
    setting = fn(cell.setting as Dir);
  } else if (cell.id === "crafter" && (cell.dir === "u" || cell.dir === "d")) {
    // Without a letter for its top, that is at the north side.
    const top = fn((cell.setting.match(/^[nesw]/)?.[0] ?? "n") as Dir);
    setting = (top === "n" ? "" : top) + (cell.setting.endsWith("*") ? "*" : "");
  }

  const cart = cell.cart ? { ...cell.cart, dir: transformDir(cell.cart.dir, fn) } : undefined;
  const frame: Frame | undefined = cell.frame
    ? { ...cell.frame, dir: transformDir(cell.frame.dir as Dir, fn) }
    : undefined;

  const mob = cell.mob ? { ...cell.mob, dir: transformDir(cell.mob.dir, fn) } : undefined;

  const rawProps = cell.rawProps && transformRawProps(cell.rawProps, fn);

  return { ...cell, dir, setting, cart, frame, mob, ...(rawProps && { rawProps }) };
}

function rotateVolumeCWOnce(vol: Volume): Volume {
  const [W, H, D] = vol.size;
  const cells = new Map<string, VolumeCell>();
  for (const vc of vol.cells.values()) {
    const [x, y, z] = vc.pos;
    const nx = D - 1 - z;
    const nz = x;
    cells.set(keyOf(nx, y, nz), {
      ...vc,
      pos: [nx, y, nz],
      cell: transformCellDirs(vc.cell, (d) => CW[d]),
    });
  }
  const boxes = vol.boxes.map(({ label, aabb }) => ({
    label,
    aabb: {
      min: [D - 1 - aabb.max[2], aabb.min[1], aabb.min[0]] as Vec,
      max: [D - 1 - aabb.min[2], aabb.max[1], aabb.max[0]] as Vec,
    },
  }));
  const rotateAxis = (a?: SignedAxis): SignedAxis | undefined => {
    if (!a) return undefined;
    const map: Record<SignedAxis, SignedAxis> = {
      x: "z",
      z: "-x",
      "-x": "-z",
      "-z": "x",
      y: "y",
      "-y": "-y",
    };
    return map[a];
  };
  return {
    ...vol,
    size: [D, H, W],
    cells,
    boxes,
    implicitAxis: rotateAxis(vol.implicitAxis),
  };
}

function flipVolume(vol: Volume, axis: "x" | "z"): Volume {
  const [W, H, D] = vol.size;
  const fn = axis === "x" ? (d: Dir) => FLIP_X_DIR[d] : (d: Dir) => FLIP_Z_DIR[d];
  const cells = new Map<string, VolumeCell>();
  for (const vc of vol.cells.values()) {
    const [x, y, z] = vc.pos;
    const nx = axis === "x" ? W - 1 - x : x;
    const nz = axis === "z" ? D - 1 - z : z;
    cells.set(keyOf(nx, y, nz), {
      ...vc,
      pos: [nx, y, nz],
      cell: transformCellDirs(vc.cell, fn),
    });
  }
  const boxes = vol.boxes.map(({ label, aabb }) => ({
    label,
    aabb:
      axis === "x"
        ? {
            min: [W - 1 - aabb.max[0], aabb.min[1], aabb.min[2]] as Vec,
            max: [W - 1 - aabb.min[0], aabb.max[1], aabb.max[2]] as Vec,
          }
        : {
            min: [aabb.min[0], aabb.min[1], D - 1 - aabb.max[2]] as Vec,
            max: [aabb.max[0], aabb.max[1], D - 1 - aabb.min[2]] as Vec,
          },
  }));
  const flipAxis = (a?: SignedAxis): SignedAxis | undefined => {
    if (!a) return undefined;
    if (axis === "x") return a === "x" ? "-x" : a === "-x" ? "x" : a;
    return a === "z" ? "-z" : a === "-z" ? "z" : a;
  };
  return {
    ...vol,
    size: [W, H, D],
    cells,
    boxes,
    implicitAxis: flipAxis(vol.implicitAxis),
  };
}

export function applyTransforms(
  vol: Volume,
  rotateDeg: 0 | 90 | 180 | 270,
  flips: Array<"x" | "z">,
): Volume {
  let out = vol;
  const turns = (rotateDeg / 90) % 4;
  for (let t = 0; t < turns; t++) out = rotateVolumeCWOnce(out);
  for (const f of flips) out = flipVolume(out, f);
  return out;
}
