import { expect, test } from "vite-plus/test";
import everything from "../../mcmeta/atlas/all/data.min.json";
import places from "../../mcmeta/atlas/packed.json";
import items from "../../mcmeta/summary/assets/item_definition/data.min.json";
import models from "../../mcmeta/summary/assets/model/data.min.json";
import { BlockModel } from "../deepslate/block-model";
import { BlockState } from "../deepslate/block-state";
import { itemQuads } from "../deepslate/item-model";
import { specialQuads } from "../deepslate/special-blocks";
import { CARTS, cartModels } from "./models/carts";
import { chestModels } from "./models/chests";
import { allMobModels } from "./models/mobs";
import { allBlockIds } from "./resources";
import { shulkerModel } from "./models/shulker";
import { skullModels } from "./models/skulls";

const texturesOf = (model: { textures?: object }) =>
  Object.values(model.textures ?? {}).map((texture) =>
    typeof texture === "string" ? texture : (texture as { sprite: string }).sprite,
  );

test("has every texture that is drawn, as `vp run assets` leaves out what it does not know of", () => {
  const drawn = new Set<string>();
  const ours = [...chestModels, ...skullModels, ...allMobModels];
  for (const id of CARTS) ours.push(...cartModels(id));
  const all: object[] = [shulkerModel, ...Object.values(models as object)];
  for (const [, model] of ours) all.push(model);
  for (const model of all)
    for (const texture of texturesOf(model))
      if (!texture.startsWith("#")) drawn.add(texture.replace("minecraft:", ""));

  const atlas = {
    getTextureAtlas: () => ({}) as ImageData,
    getTextureUV(id: { path: string }): [number, number, number, number] {
      drawn.add(id.path);
      return [0, 0, 1, 1];
    },
  };
  const states: Array<Record<string, string>> = [{}, { part: "foot" }, { waterlogged: "true" }];
  for (const id of allBlockIds())
    for (const properties of states) specialQuads(new BlockState(id, properties), atlas, {});
  const noModels = { ...atlas, getBlockModel: () => new BlockModel() };
  for (const { model } of Object.values(items)) itemQuads(model, noModels);

  expect(drawn.size).toBeGreaterThan(1500);
  const isLeftOut = (id: string) => Object.hasOwn(everything, id) && !Object.hasOwn(places, id);
  expect([...drawn].filter(isLeftOut)).toEqual([]);
});
