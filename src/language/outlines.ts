// Flat outlines of shapes, as the blocks that they cover, and the ready-made shapes.

/** The longest side of an outline, in blocks. */
export const MAX_SIDE = 1000;

export type Point = [number, number];

/** Which blocks a shape covers, in a box with its lowest corner at `x`, `y`. */
export interface Outline {
  x: number;
  y: number;
  width: number;
  height: number;
  /** 1 for every block in the shape, row by row. */
  cells: Uint8Array;
}

const emptyOutline = (x: number, y: number, width: number, height: number): Outline => ({
  x,
  y,
  width,
  height,
  cells: new Uint8Array(width * height),
});

export const covers = ({ x, y, width, height, cells }: Outline, px: number, py: number) =>
  px >= x && py >= y && px < x + width && py < y + height && cells[(py - y) * width + px - x] === 1;

/** The box around some points. */
export function boxOf(points: Point[]) {
  const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, width: Math.max(...xs) - x + 1, height: Math.max(...ys) - y + 1 };
}

/** The shape between whole points, which are part of it themselves. The last one joins the first. */
export function polygon(points: Point[]): Outline {
  const box = boxOf(points);
  const outline = emptyOutline(box.x, box.y, box.width, box.height);
  const { x: left, y: top, width, cells } = outline;
  const edges = points.map((from, i) => [from, points[(i + 1) % points.length]!] as const);
  const area = edges.reduce((sum, [a, b]) => sum + a[0] * b[1] - b[0] * a[1], 0);
  const turn = area < 0 ? -1 : 1;

  for (const [[ax, ay], [bx, by]] of edges) {
    const [dx, dy] = [bx - ax, by - ay];
    const steps = Math.max(Math.abs(dx), Math.abs(dy));
    // Halfway between two blocks it takes the inner one, so that both sides of a shape look the same.
    const near = (from: number, distance: number, inward: number) =>
      steps === 0
        ? from
        : from +
          (inward > 0
            ? Math.floor((2 * distance + steps) / (2 * steps))
            : Math.ceil((2 * distance - steps) / (2 * steps)));
    for (let i = 0; i <= steps; i++) {
      const px = near(ax, i * dx, -dy * turn);
      const py = near(ay, i * dy, dx * turn);
      cells[(py - top) * width + px - left] = 1;
    }
  }

  for (let y = top; y < top + box.height; y++) {
    const crossings: Array<{ at: number; way: number }> = [];
    for (const [[ax, ay], [bx, by]] of edges) {
      if (ay <= y === by <= y) continue;
      crossings.push({ at: ax + ((y - ay) * (bx - ax)) / (by - ay), way: by > ay ? 1 : -1 });
    }
    crossings.sort((a, b) => a.at - b.at);
    let winding = 0;
    crossings.forEach(({ at, way }, i) => {
      winding += way;
      if (winding === 0) return;
      const start = (y - top) * width - left;
      cells.fill(1, start + Math.ceil(at), start + Math.floor(crossings[i + 1]!.at) + 1);
    });
  }
  return outline;
}

/**
 * The blocks with their middle inside a circle, or inside an ellipse if it is not as high as wide. Of an even size,
 * the two rows in the middle count as the middle, as else a long ellipse would not reach its ends.
 */
export function ellipse(width: number, height: number): Outline {
  const outline = emptyOutline(0, 0, width, height);
  const fromMiddle = (i: number, size: number) => {
    const twice = Math.abs(2 * i + 1 - size);
    return twice > 1 ? twice / size : 0;
  };
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const [dx, dy] = [fromMiddle(x, width), fromMiddle(y, height)];
      if (dx * dx + dy * dy <= 1) outline.cells[y * width + x] = 1;
    }
  return outline;
}

/**
 * Calls `mark` for every block at the edge of what `has` holds, within a box. Neighbours may touch at only a
 * corner, unless they are to be `joined`: that takes extra blocks, which go on the inside.
 */
export function markEdge(
  has: (x: number, y: number) => boolean,
  { x: left, y: top, width, height }: Omit<Outline, "cells">,
  joined: boolean,
  mark: (x: number, y: number) => void,
) {
  /** Is this where two straight sides meet, instead of one of the steps of a diagonal? */
  const inCorner = (x: number, y: number, dx: number, dy: number) =>
    !has(x + dx, y + dy) && (joined || (has(x + 2 * dx, y) && has(x, y + 2 * dy)));
  for (let y = top; y < top + height; y++)
    for (let x = left; x < left + width; x++) {
      if (!has(x, y)) continue;
      const atEdge =
        !has(x - 1, y) ||
        !has(x + 1, y) ||
        !has(x, y - 1) ||
        !has(x, y + 1) ||
        inCorner(x, y, 1, 1) ||
        inCorner(x, y, 1, -1) ||
        inCorner(x, y, -1, 1) ||
        inCorner(x, y, -1, -1);
      if (atEdge) mark(x, y);
    }
}

type Size = Record<"width" | "height" | "corner", number>;

export interface ReadyMade {
  /** What it is, for a tooltip. */
  detail: string;
  params: Array<keyof Size>;
  outline: (size: Size) => Outline;
}

export const SHAPE_PARAMS: Record<keyof Size, { detail: string; syntax: string }> = {
  width: { syntax: "N", detail: "how wide it is" },
  height: { syntax: "N", detail: "how high it is, or the same as its width" },
  corner: { syntax: "N", detail: "how much is cut off each corner" },
};

/** An octagon, which has pointed corners if they are cut off as far as they go. */
const cutCorners = (width: number, height: number, x: number, y: number) =>
  polygon([
    [x, 0],
    [width - 1 - x, 0],
    [width - 1, y],
    [width - 1, height - 1 - y],
    [width - 1 - x, height - 1],
    [x, height - 1],
    [0, height - 1 - y],
    [0, y],
  ]);
const half = (size: number) => Math.floor((size - 1) / 2);

/** The shapes that every schematic can draw. */
export const READY_MADE: Record<string, ReadyMade> = {
  rectangle: {
    detail: "with straight corners",
    params: ["width", "height"],
    outline: ({ width, height }) => cutCorners(width, height, 0, 0),
  },
  diamond: {
    detail: "with its points in the middle of each side",
    params: ["width", "height"],
    outline: ({ width, height }) => cutCorners(width, height, half(width), half(height)),
  },
  octagon: {
    detail: "a rectangle with its corners cut off",
    params: ["width", "height", "corner"],
    outline: ({ width, height, corner }) => cutCorners(width, height, corner, corner),
  },
  circle: {
    detail: "round, or an ellipse if its height differs",
    params: ["width", "height"],
    outline: ({ width, height }) => ellipse(width, height),
  },
};

export const isReadyMade = (name: string) => Object.hasOwn(READY_MADE, name);

/** The size of a ready-made shape, with what was not given filled in. */
export function sizeOf({ width = 9, height = width, corner }: Partial<Size>): Size {
  const shortest = Math.min(width, height);
  const cut = corner ?? Math.round(shortest * 0.3);
  return { width, height, corner: Math.max(0, Math.min(cut, half(shortest))) };
}
