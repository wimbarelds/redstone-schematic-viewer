import { expect, test } from "vite-plus/test";
import { BlockDefinition } from "./block-definition";
import { BlockModel } from "./block-model";
import { Identifier } from "./identifier";
import type { Resources } from "./resources";

const SIDES = ["down", "up", "north", "south", "west", "east"];

/** The sides of a box, turned with straight textures: which way each looks, and its pixels from least to most. */
function pixelsOf(from: number[], to: number[], turned: { x?: number; y?: number }) {
  const faces = Object.fromEntries(SIDES.map((side) => [side, { texture: "#all" }]));
  const model = BlockModel.fromJson({
    textures: { all: "block/any" },
    elements: [{ from, to, faces }],
  });
  const definition = BlockDefinition.fromJson({
    variants: { "": { model: "any", uvlock: true, ...turned } },
  });
  const resources = {
    getBlockModel: () => model,
    getTextureUV: () => [0, 0, 16, 16],
  } as unknown as Resources;
  const quads = definition.quads(Identifier.parse("any"), {}, resources, {});
  return Object.fromEntries(
    quads.map((quad) => [quad.normal().map(Math.round).join(), quad.limit.map(Math.round)]),
  );
}

test("shows the part of a texture that the game does", () => {
  // From the game's own FaceBakery.defaultFaceUV.
  expect(pixelsOf([1, 2, 3], [11, 13, 14], {})).toEqual({
    "0,-1,0": [1, 2, 11, 13],
    "0,1,0": [1, 3, 11, 14],
    "0,0,-1": [5, 3, 15, 14],
    "0,0,1": [1, 3, 11, 14],
    "-1,0,0": [3, 3, 14, 14],
    "1,0,0": [2, 3, 13, 14],
  });
});

test("keeps textures straight when a block is turned", () => {
  // However it is turned, a box shows what a box that was made in that place would.
  const straight = pixelsOf([2, 1, 3], [13, 11, 14], {});
  expect(pixelsOf([3, 1, 3], [14, 11, 14], { y: 90 })).toEqual(
    pixelsOf([2, 1, 3], [13, 11, 14], {}),
  );
  expect(pixelsOf([3, 5, 2], [14, 15, 13], { x: 180 })).toEqual(
    pixelsOf([3, 1, 3], [14, 11, 14], {}),
  );
  expect(straight["0,1,0"]).toEqual([2, 3, 13, 14]);
});
