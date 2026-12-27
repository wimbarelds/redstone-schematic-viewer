import { describe, expect, it } from "vite-plus/test";
import {
  covers,
  ellipse,
  markEdge,
  polygon,
  READY_MADE,
  sizeOf,
  type Outline,
  type Point,
} from "./outlines";

function rows(outline: Outline) {
  const { x, y, width, height } = outline;
  return Array.from({ length: height }, (_, row) =>
    Array.from({ length: width }, (_, column) =>
      covers(outline, x + column, y + row) ? "#" : ".",
    ).join(""),
  );
}

function edge(outline: Outline, joined: boolean) {
  const cells = new Uint8Array(outline.cells.length);
  const { x, y, width } = outline;
  markEdge(
    (px, py) => covers(outline, px, py),
    outline,
    joined,
    (px, py) => (cells[(py - y) * width + px - x] = 1),
  );
  return rows({ ...outline, cells });
}

/** The blocks around a hole, from one block outside it. */
function around(hole: Outline, joined: boolean) {
  const box = { x: hole.x - 1, y: hole.y - 1, width: hole.width + 2, height: hole.height + 2 };
  const cells = new Uint8Array(box.width * box.height);
  markEdge(
    (px, py) => !covers(hole, px, py),
    box,
    joined,
    (px, py) => (cells[(py - box.y) * box.width + px - box.x] = 1),
  );
  return rows({ ...box, cells });
}

const readyMade = (name: string, size: Parameters<typeof sizeOf>[0]) =>
  READY_MADE[name]!.outline(sizeOf(size));
const mirrored = (lines: string[]) => lines.map((line) => line.split("").reverse().join(""));

describe("outlines of shapes", () => {
  it("covers its points and all that is between them", () => {
    const outline = polygon([
      [0, 0],
      [6, 0],
      [6, 5],
      [3, 8],
      [0, 5],
    ]);
    expect(rows(outline)).toEqual([
      "#######",
      "#######",
      "#######",
      "#######",
      "#######",
      "#######",
      ".#####.",
      "..###..",
      "...#...",
    ]);
  });

  it("keeps where its points are", () => {
    const { x, y, width, height } = polygon([
      [5, -2],
      [8, -2],
      [8, 3],
    ]);
    expect([x, y, width, height]).toEqual([5, -2, 4, 6]);
  });

  it("does not depend on the direction or the first of its points", () => {
    const points: Point[] = [
      [0, 3],
      [11, 0],
      [17, 6],
      [9, 13],
      [2, 10],
    ];
    const expected = rows(polygon(points));
    expect(rows(polygon([...points].reverse()))).toEqual(expected);
    expect(rows(polygon([...points.slice(2), ...points.slice(0, 2)]))).toEqual(expected);
  });

  it("can have a side that goes inwards", () => {
    const outline = polygon([
      [0, 0],
      [4, 0],
      [4, 2],
      [2, 2],
      [2, 4],
      [0, 4],
    ]);
    expect(rows(outline)).toEqual(["#####", "#####", "#####", "###..", "###.."]);
    expect(edge(outline, false)).toEqual(["#####", "#...#", "#.###", "#.#..", "###.."]);
  });

  it("makes the same octagon as when it is written as points", () => {
    const written = polygon([
      [75, 0],
      [100, 25],
      [100, 75],
      [75, 100],
      [25, 100],
      [0, 75],
      [0, 25],
      [25, 0],
    ]);
    expect(rows(readyMade("octagon", { width: 101, corner: 25 }))).toEqual(rows(written));
  });

  it("makes round circles, as wide as asked", () => {
    expect(rows(ellipse(7, 7))).toEqual([
      "..###..",
      ".#####.",
      "#######",
      "#######",
      "#######",
      ".#####.",
      "..###..",
    ]);
    expect(rows(ellipse(4, 4))).toEqual([".##.", "####", "####", ".##."]);
  });

  it("makes every ready-made shape the same on all sides", () => {
    for (const name of Object.keys(READY_MADE))
      for (const [width, height] of [
        [1, 1],
        [2, 5],
        [8, 8],
        [21, 11],
        [30, 13],
      ]) {
        const lines = rows(readyMade(name, { width, height }));
        expect(lines, name).toHaveLength(height);
        expect(lines[0], name).toHaveLength(width);
        expect(mirrored(lines), name).toEqual(lines);
        expect([...lines].reverse(), name).toEqual(lines);
        expect(lines.join(""), name).toContain("#");
        // It reaches all four sides of its box.
        expect(lines[0], name).toContain("#");
        expect(lines.map((line) => line[0]).join(""), name).toContain("#");
      }
  });

  it("joins the blocks of a diagonal edge on the inside if asked", () => {
    const diamond = readyMade("diamond", { width: 7 });
    expect(edge(diamond, false)).toEqual([
      "...#...",
      "..#.#..",
      ".#...#.",
      "#.....#",
      ".#...#.",
      "..#.#..",
      "...#...",
    ]);
    expect(edge(diamond, true)).toEqual([
      "...#...",
      "..###..",
      ".##.##.",
      "##...##",
      ".##.##.",
      "..###..",
      "...#...",
    ]);
  });

  it("goes around a hole, with straight corners where the hole has those", () => {
    const square = readyMade("rectangle", { width: 2 });
    expect(around(square, false)).toEqual(["####", "#..#", "#..#", "####"]);
    expect(around(readyMade("rectangle", { width: 1 }), false)).toEqual(["###", "#.#", "###"]);
    const diamond = readyMade("diamond", { width: 5 });
    expect(around(diamond, false)).toEqual([
      "...#...",
      "..#.#..",
      ".#...#.",
      "#.....#",
      ".#...#.",
      "..#.#..",
      "...#...",
    ]);
    expect(around(diamond, true)).toEqual([
      "..###..",
      ".##.##.",
      "##...##",
      "#.....#",
      "##...##",
      ".##.##.",
      "..###..",
    ]);
  });
});

it("makes an ellipse of any size as long and as high as asked", () => {
  for (let width = 1; width <= 60; width++)
    for (let height = 1; height <= 60; height++) {
      const { cells } = ellipse(width, height);
      const name = `${width} by ${height}`;
      expect(cells.subarray(0, width).includes(1), name).toBe(true);
      expect(
        cells.some((is, i) => is && i % width === 0),
        name,
      ).toBe(true);
    }
});
