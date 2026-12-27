import { mat4 } from "gl-matrix";
import { expect, test } from "vite-plus/test";
import { BlockDefinition } from "../deepslate/block-definition";
import { BlockModel } from "../deepslate/block-model";
import { BlockState } from "../deepslate/block-state";
import type { Direction } from "../deepslate/cull";
import type { Identifier } from "../deepslate/identifier";
import type { Resources } from "../deepslate/resources";
import { quadsIn } from "./block-shapes";
import type { Vec } from "../minecraft/blocks";
import { SceneModel, type ModelBlock } from "./scene-model";

const FACES = ["up", "down", "north", "south", "east", "west"];

/** Blocks that are made of `boxes` one behind the other, each a little smaller than the last. */
function box(boxes: number, inset: number) {
  const elements = Array.from({ length: boxes }, (_, i) => ({
    from: [inset, inset, inset + i * 0.001],
    to: [16 - inset, 16 - inset, 16 - inset],
    faces: Object.fromEntries(
      FACES.map((side) => [side, { texture: "#all", ...(inset ? {} : { cullface: side }) }]),
    ),
  }));
  return BlockModel.fromJson({ textures: { all: "block/any" }, elements });
}

function pack(): Resources {
  const models: Record<string, BlockModel> = {
    stone: box(1, 0),
    glass: box(1, 0),
    furnace: box(1, 0),
    lantern: box(700, 4),
  };
  const flags: Record<string, object> = {
    stone: { opaque: true },
    furnace: { opaque: true },
    glass: { semi_transparent: true, self_culling: true },
    water: { semi_transparent: true, self_culling: true },
  };
  const definitions = Object.fromEntries(
    Object.keys(models).map((id) => {
      const model = `minecraft:${id}`;
      const turned = { "facing=east": { model, y: 90 }, "facing=up": { model, x: 270 } };
      const variants = id === "furnace" ? turned : { "": { model } };
      return [id, BlockDefinition.fromJson({ variants })];
    }),
  );
  return {
    getBlockDefinition: (id: Identifier) => definitions[id.path],
    getBlockModel: (id: Identifier) => models[id.path],
    getTextureUV: () => [0.5, 0.5, 1, 1],
    getTextureAtlas: () => ({}) as ImageData,
    getBlockFlags: (id: Identifier) => flags[id.path] ?? {},
  } as Resources;
}

/** A graphics card that remembers what is in its buffers, and what it was asked to draw with them. */
function card() {
  type Data = ArrayLike<number>;
  let bound: { data?: Data } = {};
  let made = 0;
  const uploads: Data[] = [];
  const kept = new Set<unknown>();
  const gl = {
    getExtension: () => ({}),
    createBuffer() {
      const buffer = { made: ++made };
      kept.add(buffer);
      return buffer;
    },
    deleteBuffer: (buffer: unknown) => void kept.delete(buffer),
    depthMask() {},
    bindBuffer: (_: unknown, buffer: typeof bound) => void (bound = buffer),
    bufferData(_: unknown, data: Data) {
      bound.data = data;
      uploads.push(data);
    },
    drawElements(_: unknown, count: number) {
      drawn.push({ ...attributes, indices: Array.from(bound.data!).slice(0, count) });
    },
  };
  let attributes: Record<string, Data> = {};
  const drawn: Array<Record<string, Data>> = [];
  const renderer = {
    setVertexAttr(name: string, _: number, buffer?: WebGLBuffer) {
      attributes[name] = (buffer as typeof bound).data!;
    },
  };
  return { gl: gl as unknown as WebGLRenderingContext, renderer, drawn, uploads, kept };
}

const block = (id: string, pos: Vec, properties = {}): ModelBlock => ({ id, pos, properties });
const SIZE: Vec = [20, 4, 20];

test("draws every block, without the sides that cannot be seen", () => {
  const wet = { waterlogged: "true" };
  const scene: Array<[block: ModelBlock, hidden: Direction[]]> = [
    [block("stone", [0, 0, 0]), ["east"]],
    [block("stone", [1, 0, 0]), ["west", "east"]],
    [block("furnace", [2, 0, 0], { facing: "east" }), ["west", "up"]],
    [block("furnace", [2, 1, 0], { facing: "up" }), ["down"]],
    [block("lantern", [0, 1, 0]), ["down"]],
    // The water in these: against a full block, and against more water.
    [block("lantern", [15, 1, 0], wet), ["east"]],
    [block("stone", [16, 1, 0]), []],
    [block("lantern", [17, 1, 0], wet), ["west", "east"]],
    [block("lantern", [18, 1, 0], wet), ["west"]],
    // Glass hides the side of more glass, but not that of the block behind it.
    [block("glass", [5, 0, 17]), ["up"]],
    [block("glass", [5, 1, 17]), ["down", "up"]],
    [block("stone", [5, 2, 17]), []],
  ];
  const { gl, renderer, drawn } = card();
  const resources = pack();
  const model = new SceneModel(gl);
  model.update(
    resources,
    SIZE,
    scene.map(([one]) => one),
  );
  model.draw(renderer, mat4.create(), true);

  /** The numbers of all corners of a quad, rounded so that they can be compared. No number is halfway two others. */
  const text = (...numbers: Array<ArrayLike<number>>) =>
    numbers.map((list) => Array.from(list, (n) => Math.round(n * 1000 + 0.1)));
  const expected = scene.flatMap(([{ id, pos, properties }, hidden]) => {
    const cull = Object.fromEntries(hidden.map((side) => [side, true]));
    return quadsIn(new BlockState(id, properties), resources, cull).map((quad) =>
      text(
        quad.vertices.flatMap((vertex) => vertex.pos.map((v, axis) => v + pos[axis])),
        quad.vertices.flatMap((vertex) => vertex.texture),
        quad.vertices.flatMap(() => quad.color),
        quad.vertices.flatMap(() => quad.limit),
        quad.vertices.flatMap(() => quad.normal()),
      ).join("|"),
    );
  });
  const found = drawn.flatMap((lists) => {
    const { vertPos, texCoord, vertColor, texLimit, normal } = lists;
    return Array.from({ length: vertPos.length / 12 }, (_, i) => {
      const part = (list: ArrayLike<number>, size: number) =>
        Array.from({ length: size }, (_, j) => list[i * size + j]);
      return text(
        part(vertPos, 12),
        part(texCoord, 8),
        part(vertColor, 12),
        part(texLimit, 16),
        part(normal, 12),
      ).join("|");
    });
  });
  expect(found.length).toBe(expected.length);
  expect(found.sort()).toEqual(expected.sort());
});

test("only makes the sections over again that a change is in", () => {
  const { gl, uploads } = card();
  const resources = pack();
  const model = new SceneModel(gl);
  const [here, there] = [block("stone", [0, 0, 0]), block("stone", [18, 0, 0])];
  model.update(resources, SIZE, [here, there]);
  expect(uploads.splice(0).length).toBe(10);
  model.update(resources, SIZE, [there, here]);
  expect(uploads.length).toBe(0);
  model.update(resources, SIZE, [here, there, block("stone", [18, 2, 0])]);
  expect(uploads.splice(0).length).toBe(5);
  // The side towards another section is hidden once there is something there.
  model.update(resources, SIZE, [block("stone", [15, 0, 0]), block("stone", [16, 0, 0])]);
  expect(uploads.map((data) => data.length / 4)[0]).toBe(5 * 3);
  // Another texture pack, with the same blocks.
  uploads.length = 0;
  model.update(pack(), SIZE, [block("stone", [15, 0, 0]), block("stone", [16, 0, 0])]);
  expect(uploads.length).toBe(10);
});

test("draws every quad of a section with more than 16-bit indices can address", () => {
  const { gl, renderer, drawn } = card();
  const model = new SceneModel(gl);
  const lanterns = [0, 1, 2, 3].map((x) => block("lantern", [x, 0, 0]));
  model.update(pack(), SIZE, lanterns);
  model.draw(renderer, mat4.create(), false);
  const { indices } = drawn[0];
  expect(indices.length).toBe(4 * 700 * 6 * 6);
  expect(Array.from(indices).slice(-6).join()).toBe("67196,67197,67198,67196,67198,67199");
});

test("lets the tops of a stream meet", () => {
  const { gl, renderer, drawn } = card();
  const model = new SceneModel(gl);
  const stream = [0, 1, 2].map((z) => block("water", [0, 0, z], { level: String(z) }));
  model.update(pack(), SIZE, stream);
  model.draw(renderer, mat4.create(), true);
  const { vertPos, normal } = drawn[0];
  const tops = new Map<number, Set<string>>();
  for (let i = 0; i < vertPos.length; i += 3) {
    if (vertPos[i + 1] < 0.01) continue;
    const z = Math.round(vertPos[i + 2]);
    tops.set(z, (tops.get(z) ?? new Set()).add(vertPos[i + 1].toFixed(4)));
  }
  const heights = [0, 1, 2, 3].map((z) => [...tops.get(z)!]);
  expect(heights.map((all) => all.length)).toEqual([1, 1, 1, 1]);
  // Where it starts, some of it also goes the other way.
  const down = heights.flat().slice(1).map(Number);
  expect(down).toEqual([...down].sort((a, b) => b - a));
  // Its top looks up, and a little to where it goes.
  const up = Array.from({ length: normal.length / 3 }, (_, i) => [
    normal[i * 3 + 1],
    normal[i * 3 + 2],
  ]);
  expect(up.some(([y, z]) => y > 0.9 && z > 0.01)).toBe(true);
});

test("keeps water as high as it was around a mob in it", () => {
  const water = [0, 1, 2].map((x) => block("water", [x, 0, 0]));
  const pointsOf = (blocks: ModelBlock[]) => {
    const { gl, renderer, drawn } = card();
    const model = new SceneModel(gl);
    model.update(pack(), SIZE, blocks);
    model.draw(renderer, mat4.create(), true);
    return Array.from(drawn[0].vertPos);
  };
  // The pack has no model for the frog, so only the water is drawn.
  expect(pointsOf([...water, block("cold_frog", [1, 0, 0])])).toEqual(pointsOf(water));
});

test("cleans up when it is stopped halfway", () => {
  const { gl, kept } = card();
  const model = new SceneModel(gl);
  model.update(pack(), SIZE, [block("stone", [0, 0, 0])]);
  const before = kept.size;
  const steps = model.updateSteps(pack(), SIZE, [
    block("furnace", [0, 0, 0], { facing: "east" }),
    block("stone", [18, 0, 0]),
  ]);
  steps.next();
  steps.next();
  expect(kept.size).toBeGreaterThan(before);
  steps.return();
  expect(kept.size).toBe(before);
});
