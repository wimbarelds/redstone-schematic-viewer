// The coloured frames around blocks with a note, and where the numbers on them go.
import { BlockState } from "../deepslate/block-state";
import { quadsIn } from "./block-shapes";
import type { Quad } from "../deepslate/quad";
import type { Resources } from "../deepslate/resources";
import type { mat4 } from "gl-matrix";
import type { PlacedBlock, Vec } from "../minecraft/blocks";
import { fallbackProperties } from "../minecraft/resources";

/** The lowest and highest corner of a block's model. */
export type Box = [low: Vec, high: Vec];

export interface NoteMark {
  block: Pick<PlacedBlock, "pos" | "id" | "properties">;
  colour: string;
  /** Makes it stand out from the other marks. */
  strong: boolean;
}

/** Told apart easily on stone and next to redstone, so without red and grey. */
const COLOURS = [
  "#40c4ff",
  "#ffb74d",
  "#a5d65c",
  "#f48fb1",
  "#b79cf2",
  "#fff176",
  "#4dd6b8",
  "#ffffff",
];

export const noteColour = (note: number) => COLOURS[Math.max(0, note - 1) % COLOURS.length];

/**
 * The notes of a block that its frame and badge are for. A note without words is only an inventory, which shows when
 * the pointer is on the block: it has no frame, unless the note is pointed at in the list.
 */
export const notesToMark = (
  numbers: number[],
  {
    textOf,
    all,
    pointed,
  }: { textOf: (n: number) => string | undefined; all: boolean; pointed: number[] },
) => numbers.filter((n) => pointed.includes(n) || (all && textOf(n) !== ""));

const FULL: Box = [
  [0, 0, 0],
  [1, 1, 1],
];
const px = (...sizes: Vec) => sizes.map((v) => v / 16) as Vec;

/** How far a torch reaches: its model is as wide as the block, but mostly see-through. */
function torchBox({ facing }: Record<string, string>): Box {
  if (facing === "north") return [px(6, 3, 10), px(10, 14, 16)];
  if (facing === "south") return [px(6, 3, 0), px(10, 14, 6)];
  if (facing === "west") return [px(10, 3, 6), px(16, 14, 10)];
  if (facing === "east") return [px(0, 3, 6), px(6, 14, 10)];
  return [px(6, 0, 6), px(10, 11, 10)];
}

/** The edges of a model, each of them once. */
function linesOf(quads: Quad[]): Line[] {
  const lines = new Map<string, Line>();
  for (const quad of quads) {
    const corners = quad.vertices.map(({ pos }): Vec => pos);
    corners.forEach((from, i) => {
      const to = corners[(i + 1) % 4];
      const ends = [from, to].map((p) => p.map((v) => Math.round(v * 1000)).join());
      if (ends[0] !== ends[1]) lines.set(ends.sort().join("|"), [from, to]);
    });
  }
  return [...lines.values()];
}

interface Model {
  box: Box;
  lines: Line[];
  /** What the pointer can hit: boxes, and sides of the model by their corners. */
  boxes: Box[];
  sides: Vec[][];
}

const AROUND: Box = [
  [-1, -1, -1],
  [2, 2, 2],
];
/** Things flatter than this are made thicker for the pointer, or it would never hit them side-on. */
const FLAT = 1.5 / 16;

function boundsOf(points: Vec[], pad = 0): Box {
  const along = (pick: (...values: number[]) => number, by: number) =>
    [0, 1, 2].map((axis) => pick(...points.map((point) => point[axis])) + by) as Vec;
  return [along(Math.min, -pad), along(Math.max, pad)];
}

/** How far along a ray it enters a box, if it does. */
export function hitBox(from: Vec, ray: Vec, [low, high]: Box): number | undefined {
  let enter = 0;
  let leave = Infinity;
  for (let axis = 0; axis < 3; axis++) {
    if (Math.abs(ray[axis]) < 1e-12) {
      if (from[axis] < low[axis] || from[axis] > high[axis]) return undefined;
      continue;
    }
    const a = (low[axis] - from[axis]) / ray[axis];
    const b = (high[axis] - from[axis]) / ray[axis];
    enter = Math.max(enter, Math.min(a, b));
    leave = Math.min(leave, Math.max(a, b));
  }
  return enter <= leave ? enter : undefined;
}

const minus = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/** How far along a ray it goes through a side with these four corners, if it does. */
export function hitSide(from: Vec, ray: Vec, [a, b, c, d]: Vec[]): number | undefined {
  const triangle = (p: Vec, q: Vec, r: Vec) => {
    const [first, second] = [minus(q, p), minus(r, p)];
    const across = cross(ray, second);
    const size = dot(first, across);
    if (Math.abs(size) < 1e-12) return undefined;
    const start = minus(from, p);
    const u = dot(start, across) / size;
    const other = cross(start, first);
    const v = dot(ray, other) / size;
    const at = dot(second, other) / size;
    return u >= 0 && v >= 0 && u + v <= 1 && at >= 0 ? at : undefined;
  };
  return triangle(a, b, c) ?? triangle(a, c, d);
}

/** Measures the models of blocks. */
export function createMeasure(resources: Resources) {
  const models = new Map<string, Model>();
  /** Saves putting the properties together for every block whenever the pointer moves. */
  const modelOfBlock = new WeakMap<NoteMark["block"], Model>();
  const boxed = (box: Box, boxes = [box]): Model => ({
    box,
    lines: edgesOf(box),
    boxes,
    sides: [],
  });

  function measure(id: string, properties: Record<string, string>): Model {
    if (id.endsWith("torch")) return boxed(torchBox(properties));
    const state = new BlockState(`minecraft:${id}`, {
      ...fallbackProperties(id),
      ...properties,
    });
    const quads = quadsIn(state, resources);
    if (!quads.length) return boxed(FULL);
    const low: Vec = [1, 1, 1];
    const high: Vec = [0, 0, 0];
    for (const quad of quads)
      for (const { pos } of quad.vertices)
        pos.forEach((v, axis) => {
          // What sticks out, such as the head of a piston, is not part of the frame.
          low[axis] = Math.min(low[axis], Math.max(0, v));
          high[axis] = Math.max(high[axis], Math.min(1, v));
        });
    // Dust is made of loose halves, whose edges would run right through it.
    const sides = quads.map((quad) => quad.vertices.map(({ pos }): Vec => pos));
    const thick = () => sides.map((side) => boundsOf(side, FLAT / 2));
    if (id === "redstone_wire") return boxed([low, high], thick());
    const isFlat = high.some((v, axis) => v - low[axis] < FLAT);
    return { box: [low, high], lines: linesOf(quads), boxes: isFlat ? thick() : [], sides };
  }

  function modelOf(block: NoteMark["block"]) {
    const known = modelOfBlock.get(block);
    if (known) return known;
    const { id, properties } = block;
    const key = `${id}|${Object.entries(properties).join("|")}`;
    let model = models.get(key);
    if (!model) models.set(key, (model = measure(id, properties)));
    modelOfBlock.set(block, model);
    return model;
  }

  return {
    box: (block: NoteMark["block"]) =>
      modelOf(block).box.map((corner) => corner.map((v, axis) => v + block.pos[axis])) as Box,
    /** The edges of a block's model, as if it were at [0, 0, 0]. */
    lines: (block: NoteMark["block"]) => modelOf(block).lines,
    /** How far along a ray it meets the model of a block, if it does. */
    hit(from: Vec, ray: Vec, block: NoteMark["block"]): number | undefined {
      const { boxes, sides } = modelOf(block);
      const start = minus(from, block.pos);
      let nearest: number | undefined;
      const take = (at: number | undefined) => {
        if (at !== undefined && at < (nearest ?? Infinity)) nearest = at;
      };
      for (const box of boxes) take(hitBox(start, ray, box));
      // Models reach a little past their own block at most, so most of them can be skipped.
      if (sides.length && hitBox(start, ray, AROUND) !== undefined)
        for (const side of sides) take(hitSide(start, ray, side));
      return nearest;
    },
  };
}

export interface Face {
  /** In order around the face. */
  corners: Vec[];
  centre: Vec;
}

/** The six sides of a box. */
export function facesOf([low, high]: Box): Array<Face & { axis: number; sign: 1 | -1 }> {
  return [0, 1, 2].flatMap((axis) =>
    ([-1, 1] as const).map((sign) => {
      const [u, v] = [0, 1, 2].filter((other) => other !== axis);
      const corners = [
        [low[u], low[v]],
        [high[u], low[v]],
        [high[u], high[v]],
        [low[u], high[v]],
      ].map(([a, b]) => {
        const corner: Vec = [0, 0, 0];
        corner[axis] = (sign > 0 ? high : low)[axis];
        corner[u] = a;
        corner[v] = b;
        return corner;
      });
      const centre = [0, 1, 2].map((i) => (corners[0][i] + corners[2][i]) / 2) as Vec;
      return { axis, sign, corners, centre };
    }),
  );
}

/** Whether a line from `from` to `to` meets one of the boxes before it gets there. */
export function isCovered(from: Vec, to: Vec, boxes: Box[]) {
  const ray = to.map((v, axis) => v - from[axis]);
  // The point lies on a block itself, so leave some room at the end.
  const end = 1 - 0.02 / Math.hypot(...ray);
  return boxes.some(([low, high]) => {
    let enter = 0;
    let leave = end;
    for (let axis = 0; axis < 3; axis++) {
      if (Math.abs(ray[axis]) < 1e-9) {
        if (from[axis] <= low[axis] || from[axis] >= high[axis]) return false;
        continue;
      }
      const a = (low[axis] - from[axis]) / ray[axis];
      const b = (high[axis] - from[axis]) / ray[axis];
      enter = Math.max(enter, Math.min(a, b));
      leave = Math.min(leave, Math.max(a, b));
    }
    return enter < leave;
  });
}

/**
 * The same question as `isCovered`, for many lines through many boxes: it only looks at the boxes in the cells that a
 * line goes through, as the labels ask it a thousand times for every frame.
 */
export function createCover(boxes: Box[]) {
  const low = [0, 1, 2].map((i) =>
    Math.floor(boxes.reduce((v, b) => Math.min(v, b[0][i]), Infinity)),
  );
  const high = [0, 1, 2].map((i) =>
    Math.ceil(boxes.reduce((v, b) => Math.max(v, b[1][i]), -Infinity)),
  );
  const size = high.map((v, axis) => v - low[axis]);
  const keyOf = (x: number, y: number, z: number) =>
    x - low[0] + size[0] * (y - low[1] + size[1] * (z - low[2]));
  const cells = new Map<number, Box[]>();
  for (const box of boxes) {
    const [from, to] = [box[0].map(Math.floor), box[1].map(Math.ceil)];
    for (let x = from[0]; x < to[0]; x++)
      for (let y = from[1]; y < to[1]; y++)
        for (let z = from[2]; z < to[2]; z++) {
          const key = keyOf(x, y, z);
          const inCell = cells.get(key);
          if (inCell) inCell.push(box);
          else cells.set(key, [box]);
        }
  }

  return (from: Vec, to: Vec) => {
    if (!cells.size) return false;
    const ray = to.map((v, axis) => v - from[axis]) as Vec;
    const start = hitBox(from, ray, [low as Vec, high as Vec]);
    if (start === undefined) return false;
    const steps = ray.map((v) => (Math.abs(v) < 1e-9 ? 0 : Math.sign(v)));
    const cell = ray.map((v, axis) =>
      Math.min(high[axis] - 1, Math.max(low[axis], Math.floor(from[axis] + v * start))),
    ) as Vec;
    /** How far along the line it leaves the cell on this axis. */
    const leaves = (axis: number) =>
      steps[axis] ? (cell[axis] + (steps[axis] > 0 ? 1 : 0) - from[axis]) / ray[axis] : Infinity;
    const next = [leaves(0), leaves(1), leaves(2)];
    for (;;) {
      const inCell = cells.get(keyOf(...cell));
      if (inCell && isCovered(from, to, inCell)) return true;
      const axis = next[0] <= next[1] && next[0] <= next[2] ? 0 : next[1] <= next[2] ? 1 : 2;
      if (next[axis] >= 1) return false;
      cell[axis] += steps[axis];
      if (cell[axis] < low[axis] || cell[axis] >= high[axis]) return false;
      next[axis] = leaves(axis);
    }
  };
}

const VERTEX = `
  attribute vec3 aPos;
  attribute vec3 aOther;
  attribute float aSide;
  uniform mat4 uProj;
  uniform mat4 uView;
  uniform vec3 uLow;
  uniform vec3 uSize;
  uniform vec2 uViewport;
  uniform float uWidth;
  uniform bool uFlat;
  const float NEAR = -0.11;
  vec4 place(vec3 corner) {
    vec4 at = uView * vec4(uLow + corner * uSize, 1.0);
    // A little closer to the eye than the block, whose sides would show through otherwise.
    if (uFlat) at.z += 0.02;
    else at.xyz *= 1.0 - 0.02 / max(0.1, length(at.xyz));
    return at;
  }
  void main() {
    vec4 at = place(aPos);
    if (aSide == 0.0) at = uProj * at;
    else {
      vec4 other = place(aOther);
      if (!uFlat) {
        if (at.z > NEAR && other.z > NEAR) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        // Of lines that go past the eye, only the part in front of it can be drawn.
        if (at.z > NEAR) at = mix(at, other, (at.z - NEAR) / (at.z - other.z));
        else if (other.z > NEAR) other = mix(other, at, (other.z - NEAR) / (other.z - at.z));
      }
      at = uProj * at;
      other = uProj * other;
      vec2 along = (other.xy / other.w - at.xy / at.w) * uViewport;
      along = length(along) < 0.001 ? vec2(1.0, 0.0) : normalize(along);
      vec2 out_ = vec2(-along.y, along.x) * aSide - along;
      at.xy += out_ * uWidth / uViewport * at.w;
    }
    gl_Position = at;
  }`;
const FRAGMENT = `
  precision mediump float;
  uniform vec4 uColor;
  void main() { gl_FragColor = uColor; }`;

const UNIT_FACES = facesOf(FULL);

type Line = [from: Vec, to: Vec];

function edgesOf([low, high]: Box): Line[] {
  return [0, 1, 2].flatMap((axis) =>
    [0, 1, 2, 3].map((side): Line => {
      const from: Vec = [...low];
      if (side & 1) from[(axis + 1) % 3] = high[(axis + 1) % 3];
      if (side & 2) from[(axis + 2) % 3] = high[(axis + 2) % 3];
      const to: Vec = [...from];
      to[axis] = high[axis];
      return [from, to];
    }),
  );
}

/** Two triangles for each line: position, other end, side. */
const lineVertices = (lines: Line[]) =>
  lines.flatMap(([from, to]) => {
    // Seen from the other end, left and right trade places.
    const a = [...from, ...to, 1];
    const b = [...from, ...to, -1];
    const c = [...to, ...from, -1];
    const d = [...to, ...from, 1];
    return [...a, ...b, ...c, ...c, ...b, ...d];
  });

const CUBE_SIDES = UNIT_FACES.flatMap(({ corners: [a, b, c, d] }) =>
  [a, b, c, a, c, d].flatMap((corner) => [...corner, 0, 0, 0, 0]),
);
const CUBE_EDGES = lineVertices(edgesOf(FULL));
const FLOATS = 7;

export interface MarkView {
  projection: mat4;
  view: mat4;
  width: number;
  height: number;
  ratio: number;
  flat: boolean;
}

/** Draws lines in a scene that is there already. */
export function createMarkPainter(gl: WebGLRenderingContext, program: WebGLProgram) {
  const makeBuffer = (vertices: number[]) => {
    const buffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.STATIC_DRAW);
    return { buffer, count: vertices.length / FLOATS };
  };
  const sides = makeBuffer(CUBE_SIDES);
  const edges = makeBuffer(CUBE_EDGES);
  /** The lines that were drawn last, which are often drawn again. */
  let shape: { lines: Line[]; drawable: ReturnType<typeof makeBuffer> } | undefined;

  const attributes = [
    { at: gl.getAttribLocation(program, "aPos"), size: 3, offset: 0 },
    { at: gl.getAttribLocation(program, "aOther"), size: 3, offset: 12 },
    { at: gl.getAttribLocation(program, "aSide"), size: 1, offset: 24 },
  ];
  const uniform = Object.fromEntries(
    ["uProj", "uView", "uLow", "uSize", "uViewport", "uWidth", "uFlat", "uColor"].map((name) => [
      name,
      gl.getUniformLocation(program, name),
    ]),
  );

  function begin(on: MarkView) {
    gl.useProgram(program);
    for (const { at } of attributes) gl.enableVertexAttribArray(at);
    gl.uniformMatrix4fv(uniform.uProj, false, on.projection);
    gl.uniformMatrix4fv(uniform.uView, false, on.view);
    gl.uniform2f(uniform.uViewport, on.width, on.height);
    gl.uniform1i(uniform.uFlat, on.flat ? 1 : 0);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.CULL_FACE);
    gl.depthMask(false);
  }

  function end() {
    for (const { at } of attributes) gl.disableVertexAttribArray(at);
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
  }

  function setBox([low, high]: Box, width: number) {
    gl.uniform3f(uniform.uLow, ...low);
    gl.uniform3f(uniform.uSize, ...(high.map((v, axis) => v - low[axis]) as Vec));
    gl.uniform1f(uniform.uWidth, width);
  }

  function draw({ buffer, count }: ReturnType<typeof makeBuffer>, colour: string, alpha: number) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    for (const { at, size, offset } of attributes)
      gl.vertexAttribPointer(at, size, gl.FLOAT, false, FLOATS * 4, offset);
    const rgb = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16) / 255) as Vec;
    gl.uniform4f(uniform.uColor, ...rgb, alpha);
    gl.drawArrays(gl.TRIANGLES, 0, count);
  }

  return {
    marks(marks: Array<Pick<NoteMark, "colour" | "strong"> & { box: Box }>, on: MarkView) {
      begin(on);
      // The strong ones last, so that they end up on top.
      for (const { box, colour, strong } of [...marks].sort((a, b) => +a.strong - +b.strong)) {
        setBox(box, (strong ? 3.5 : 2.5) * on.ratio);
        // Only a note that is pointed at shows through what is in front of it, to be found.
        if (strong) {
          gl.disable(gl.DEPTH_TEST);
          draw(edges, colour, 0.6);
          gl.enable(gl.DEPTH_TEST);
        }
        draw(sides, colour, strong ? 0.3 : 0.1);
        draw(edges, colour, 1);
      }
      end();
    },
    /** Draws the edges of these boxes, like the game does for hitboxes. */
    hitboxes(boxes: Box[], on: MarkView) {
      begin(on);
      for (const box of boxes) {
        setBox(box, 1.5 * on.ratio);
        gl.disable(gl.DEPTH_TEST);
        draw(edges, "#ffffff", 0.3);
        gl.enable(gl.DEPTH_TEST);
        draw(edges, "#ffffff", 1);
      }
      end();
    },
    /** Draws the edges of the block at a position, or these lines within it. */
    wireframe([x, y, z]: Vec, lines: Line[] | undefined, width: number, on: MarkView) {
      if (lines && shape?.lines !== lines) {
        if (shape) gl.deleteBuffer(shape.drawable.buffer);
        shape = { lines, drawable: makeBuffer(lineVertices(lines)) };
      }
      const drawable = lines ? shape!.drawable : edges;
      begin(on);
      setBox(
        [
          [x, y, z],
          [x + 1, y + 1, z + 1],
        ],
        width * on.ratio,
      );
      gl.disable(gl.DEPTH_TEST);
      // Every line of a detailed model showing through would make it hard to read.
      draw(drawable, "#ffffff", lines ? 0.12 : 0.25);
      gl.enable(gl.DEPTH_TEST);
      draw(drawable, "#ffffff", 1);
      end();
    },
  };
}

export const MARK_SHADERS = [VERTEX, FRAGMENT] as const;
