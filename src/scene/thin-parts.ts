// In 2D, what is seen from its side can be too thin to see, such as dust and rails, which have no thickness at all.
// These get a strip in the colours of their own textures, as thick as it takes to see them.
import { fallbackProperties } from "../minecraft/resources";
import { BlockState } from "../deepslate/block-state";
import type { Quad } from "../deepslate/quad";
import { createProgram } from "../deepslate/renderer";
import type { Resources } from "../deepslate/resources";
import type { mat4 } from "gl-matrix";
import type { Vec } from "../minecraft/blocks";
import { quadsIn } from "./block-shapes";
import type { ModelBlock } from "./scene-model";

/** The directions to the right, up and towards the camera, each along an axis of the scene. */
export interface Facing {
  right: Vec;
  up: Vec;
  back: Vec;
}

/** Anything thinner than this gets thicker, up to this. */
const THIN = 2 / 16;

const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export interface Ink {
  colour: Vec;
  /** How much of the texture is not see-through, up to 1. */
  filled: number;
}

export interface Strip {
  corners: Vec[];
  colour: Vec;
}

/** From where to where points are along an axis. */
function range(points: Vec[], axis: Vec): [number, number] {
  const along = points.map((point) => dot(point, axis));
  return [Math.min(...along), Math.max(...along)];
}

/** The strips for one block, as if it were at [0, 0, 0]. */
export function stripsFor(quads: Quad[], facing: Facing, inkOf: (quad: Quad) => Ink): Strip[] {
  if (!quads.length) return [];
  const sides = quads.map((quad) => ({
    quad,
    points: quad.vertices.map(({ pos }): Vec => pos),
    isSeen: Math.abs(dot(quad.normal() as Vec, facing.back)) > 0.1,
  }));
  const points = sides.flatMap((side) => side.points);
  // Nothing of it faces the camera, as for dust that climbs a wall.
  const isEdgeOn = !sides.some(({ isSeen }) => isSeen);
  const front = range(points, facing.back)[1] + 0.002;

  const all: Strip[] = [];
  for (const [thin, wide] of [
    [facing.up, facing.right],
    [facing.right, facing.up],
  ] as const) {
    const [low, high] = range(points, thin);
    const isThin = high - low < THIN - 0.001;
    if (!isThin && !isEdgeOn) continue;
    // The block goes from 0 to 1, or from -1 to 0 along an axis that points the other way.
    const start = dot(thin, [1, 1, 1]) > 0 ? 0 : -1;
    const strips = new Map<string, Strip & { filled: number }>();
    for (const { quad, points: own } of sides) {
      const [from, to] = range(own, wide);
      if (to - from < 0.02) continue;
      const [bottom, top] = isThin ? [low, high] : range(own, thin);
      if (top - bottom >= THIN - 0.001) continue;
      // It grows away from the side of the block that it lies against.
      const base = bottom - start < start + 1 - top ? bottom : top - THIN;
      const { colour, filled } = inkOf(quad);
      const key = [from, to, base].map((n) => n.toFixed(2)).join();
      // Of layers on top of each other, the one with the most in it.
      if ((strips.get(key)?.filled ?? -1) >= filled) continue;
      const corners = [
        [from, base],
        [to, base],
        [to, base + THIN],
        [from, base + THIN],
      ].map(
        ([w, t]) =>
          [0, 1, 2].map((i) => wide[i]! * w! + thin[i]! * t! + facing.back[i]! * front) as Vec,
      );
      strips.set(key, { corners, colour, filled });
    }
    all.push(...strips.values());
    if (isThin) break;
  }
  return all;
}

/** Makes dark colours lighter, as a thin line needs more light to be seen. */
export function lighten(colour: Vec): Vec {
  const top = Math.max(...colour, 0.02);
  return colour.map((n) => (n * (0.35 + 0.65 * top)) / top) as Vec;
}

export function createThinParts(gl: WebGLRenderingContext, resources: Resources) {
  const program = createProgram(
    gl,
    `attribute vec3 aPos;
     attribute vec3 aColour;
     uniform mat4 uProj;
     uniform mat4 uView;
     varying vec3 vColour;
     void main() { vColour = aColour; gl_Position = uProj * uView * vec4(aPos, 1.0); }`,
    `precision mediump float;
     varying vec3 vColour;
     void main() { gl_FragColor = vec4(vColour, 1.0); }`,
  );
  const places = [gl.getAttribLocation(program, "aPos"), gl.getAttribLocation(program, "aColour")];
  const buffer = gl.createBuffer()!;
  let count = 0;

  const atlas = resources.getTextureAtlas();
  const inks = new Map<string, Ink>();
  function inkOf(quad: Quad): Ink {
    const { width, height, data } = atlas;
    const [u0, v0, u1, v1] = quad.limit;
    const key = [u0, v0, u1, v1].join();
    let ink = inks.get(key);
    if (!ink) {
      const sum = [0, 0, 0, 0];
      let all = 0;
      for (let y = Math.round(v0 * height); y < Math.round(v1 * height); y++)
        for (let x = Math.round(u0 * width); x < Math.round(u1 * width); x++) {
          const at = (y * width + x) * 4;
          const alpha = data[at + 3]! / 255;
          for (let i = 0; i < 3; i++) sum[i] += (data[at + i]! / 255) * alpha;
          sum[3] += alpha;
          all++;
        }
      const most = sum[3]! || 1;
      const colour: Vec = [sum[0]! / most, sum[1]! / most, sum[2]! / most];
      inks.set(key, (ink = { colour, filled: sum[3]! / (all || 1) }));
    }
    const colour = lighten(ink.colour.map((n, i) => n * quad.color[i]!) as Vec);
    return { colour, filled: ink.filled };
  }

  const known = new Map<string, Strip[]>();
  let seenFrom = "";

  return {
    /** Makes the strips for these blocks, as seen from one side. */
    update(blocks: ModelBlock[], facing: Facing, offsetOf: (block: ModelBlock) => Vec) {
      const from = [facing.right, facing.up].join();
      if (from !== seenFrom) known.clear();
      seenFrom = from;
      const vertices: number[] = [];
      for (const block of blocks) {
        const { id, properties, pos } = block;
        const key = `${id}|${Object.entries(properties).join("|")}`;
        let strips = known.get(key);
        if (!strips) {
          const state = new BlockState(`minecraft:${id}`, {
            ...fallbackProperties(id),
            ...properties,
          });
          known.set(key, (strips = stripsFor(quadsIn(state, resources), facing, inkOf)));
        }
        if (!strips.length) continue;
        const offset = offsetOf(block);
        for (const { corners, colour } of strips)
          for (const corner of [0, 1, 2, 0, 2, 3])
            vertices.push(...corners[corner]!.map((n, i) => n + pos[i]! + offset[i]!), ...colour);
      }
      count = vertices.length / 6;
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.STATIC_DRAW);
    },
    draw(projection: mat4, view: mat4) {
      if (!count) return;
      gl.useProgram(program);
      gl.uniformMatrix4fv(gl.getUniformLocation(program, "uProj"), false, projection);
      gl.uniformMatrix4fv(gl.getUniformLocation(program, "uView"), false, view);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      places.forEach((place, i) => {
        gl.enableVertexAttribArray(place);
        gl.vertexAttribPointer(place, 3, gl.FLOAT, false, 24, i * 12);
      });
      gl.disable(gl.CULL_FACE);
      gl.drawArrays(gl.TRIANGLES, 0, count);
      gl.enable(gl.CULL_FACE);
      for (const place of places) gl.disableVertexAttribArray(place);
    },
    dispose() {
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
    },
  };
}
