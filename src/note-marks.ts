// The coloured frames around blocks with a note, and where the numbers on them go.
import { BlockState, Mesh, SpecialRenderers } from "deepslate";
import type { Resources } from "deepslate";
import type { mat4 } from "gl-matrix";
import type { PlacedBlock, Vec } from "./blocks";
import { fallbackProperties } from "./resources";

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
function linesOf(mesh: Mesh): Line[] {
  const lines = new Map<string, Line>();
  for (const quad of mesh.quads) {
    const corners = quad.vertices().map(({ pos }) => pos.components() as Vec);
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
}

/** Measures the models of blocks. */
export function createMeasure(resources: Resources) {
  const models = new Map<string, Model>();
  const boxed = (box: Box) => ({ box, lines: edgesOf(box) });

  function measure(id: string, properties: Record<string, string>): Model {
    if (id.endsWith("torch")) return boxed(torchBox(properties));
    const state = new BlockState(`minecraft:${id}`, {
      ...fallbackProperties(id),
      ...properties,
    });
    const mesh = new Mesh();
    try {
      const definition = resources.getBlockDefinition(state.getName());
      if (definition)
        mesh.merge(
          definition.getMesh(state.getName(), state.getProperties(), resources, resources, {}),
        );
      mesh.merge(SpecialRenderers.getBlockMesh(state, undefined, resources, {}));
    } catch (error) {
      console.warn(`Cannot measure ${id}`, error);
    }
    if (mesh.isEmpty()) return boxed(FULL);
    const low: Vec = [1, 1, 1];
    const high: Vec = [0, 0, 0];
    for (const quad of mesh.quads)
      for (const { pos } of quad.vertices())
        pos.components().forEach((v, axis) => {
          // What sticks out, such as the head of a piston, is not part of the frame.
          low[axis] = Math.min(low[axis], Math.max(0, v));
          high[axis] = Math.max(high[axis], Math.min(1, v));
        });
    // Dust is made of loose halves, whose edges would run right through it.
    if (id === "redstone_wire") return boxed([low, high]);
    return { box: [low, high], lines: linesOf(mesh) };
  }

  function modelOf({ id, properties }: Omit<NoteMark["block"], "pos">) {
    const key = `${id}|${Object.entries(properties).join("|")}`;
    let model = models.get(key);
    if (!model) models.set(key, (model = measure(id, properties)));
    return model;
  }

  return {
    box: (block: NoteMark["block"]) =>
      modelOf(block).box.map((corner) => corner.map((v, axis) => v + block.pos[axis])) as Box,
    /** The edges of a block's model, as if it were at [0, 0, 0]. */
    lines: (block: NoteMark["block"]) => modelOf(block).lines,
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
  vec4 place(vec3 corner) {
    vec4 at = uView * vec4(uLow + corner * uSize, 1.0);
    // A little closer to the eye than the block, whose sides would show through otherwise.
    if (uFlat) at.z += 0.02;
    else at.xyz *= 1.0 - 0.02 / max(0.1, length(at.xyz));
    return uProj * at;
  }
  void main() {
    vec4 at = place(aPos);
    if (aSide != 0.0) {
      vec4 other = place(aOther);
      // Lines that go behind the eye cannot be drawn like this.
      if (at.w < 0.05 || other.w < 0.05) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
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

/** Draws lines in a scene that is there already, faint where something is in front of them. */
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
        gl.disable(gl.DEPTH_TEST);
        draw(edges, colour, strong ? 0.6 : 0.25);
        gl.enable(gl.DEPTH_TEST);
        draw(sides, colour, strong ? 0.3 : 0.1);
        draw(edges, colour, 1);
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
