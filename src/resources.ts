// Feeds the block models and texture atlas from misode/mcmeta to deepslate.
import { BlockDefinition, BlockModel, Identifier, TextureAtlas, upperPowerOfTwo } from "deepslate";
import type { Resources } from "deepslate";
import blockstates from "../mcmeta/summary/assets/block_definition/data.min.json";
import models from "../mcmeta/summary/assets/model/data.min.json";
import uvMap from "../mcmeta/atlas/all/data.min.json";
import { CARTS, cartDefinition, cartModels } from "./carts";
import { chestDefinitions, chestModels } from "./chests";
import { frameModel, frameVariants } from "./frames";
import { shulkerDefinition, shulkerModel, shulkerModelName } from "./shulker";

type Json = Record<string, any>;
const states = blockstates as Json;

export const isBlock = (id: string) => CARTS.has(id) || Object.hasOwn(states, id);

/** Properties of the first variant, for blocks that the notation says nothing about. */
export function fallbackProperties(id: string): Record<string, string> {
  const key = Object.keys(states[id]?.variants ?? {})[0];
  return key ? Object.fromEntries(key.split(",").map((part) => part.split("="))) : {};
}

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load ${src}. Run "pnpm assets".`));
    img.src = src;
  });
}

export async function loadResources() {
  const atlas = await loadImage(`${import.meta.env.BASE_URL}atlas.png`);

  const definitions: Record<string, BlockDefinition> = {};
  for (const [id, json] of Object.entries(states))
    definitions["minecraft:" + id] = BlockDefinition.fromJson(json);

  for (const id of CARTS)
    definitions["minecraft:" + id] = BlockDefinition.fromJson(cartDefinition(id, states));

  for (const [id, json] of chestDefinitions)
    definitions["minecraft:" + id] = BlockDefinition.fromJson(json);

  definitions["minecraft:shulker_box"] = BlockDefinition.fromJson(shulkerDefinition);

  const blockModels: Record<string, BlockModel> = {};
  blockModels[shulkerModelName] = BlockModel.fromJson(shulkerModel);
  for (const [name, json] of chestModels) blockModels[name] = BlockModel.fromJson(json);
  for (const id of CARTS)
    for (const [name, json] of cartModels(id)) blockModels[name] = BlockModel.fromJson(json);
  for (const [id, json] of Object.entries(models as Json)) {
    const textures = json.textures as Json | undefined;
    for (const [key, value] of Object.entries(textures ?? {}))
      if (value?.sprite) textures![key] = value.sprite;
    blockModels["minecraft:" + id] = BlockModel.fromJson(json);
  }
  for (const model of Object.values(blockModels))
    model.flatten({ getBlockModel: (id) => blockModels[id.toString()] });

  const size = upperPowerOfTwo(Math.max(atlas.width, atlas.height));
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d")!;
  context.drawImage(atlas, 0, 0);

  const uvs: Record<string, [number, number, number, number]> = {};
  for (const [id, [u, v, du, dv]] of Object.entries(uvMap as unknown as Record<string, number[]>)) {
    // Animated textures are stacked vertically: keep the first frame.
    const height = du !== dv && /^(block|item)\//.test(id) ? du : dv;
    uvs[Identifier.create(id).toString()] = [
      u / size,
      v / size,
      (u + du) / size,
      (v + height) / size,
    ];
  }
  const textureAtlas = new TextureAtlas(context.getImageData(0, 0, size, size), uvs);

  /** Registers a frame with its item, so that blocks asking for it can be drawn. False if the item has no flat texture. */
  const frameVariantsSoFar: Record<string, Record<string, Json>> = {};
  function addFrame(frame: string, item: string) {
    const texture = item
      ? ["item/" + item, "block/" + item].find((t) => uvs[Identifier.create(t).toString()])
      : undefined;
    const key = item || "none";
    const name = `minecraft:block/${frame}_${key}`;
    if (!blockModels[name]) {
      const template = (models as Json)["block/template_item_frame"].elements;
      const built = BlockModel.fromJson(frameModel(frame, key, template, texture));
      built.flatten({ getBlockModel: (id) => blockModels[id.toString()] });
      blockModels[name] = built;
    }
    const variants = Object.assign((frameVariantsSoFar[frame] ??= {}), frameVariants(name, key));
    definitions["minecraft:" + frame] = BlockDefinition.fromJson({ variants });
    return !item || texture !== undefined;
  }

  const resources: Resources = {
    getBlockDefinition: (id) => definitions[id.toString()],
    getBlockModel: (id) => blockModels[id.toString()],
    getTextureUV: (id) => textureAtlas.getTextureUV(id),
    getTextureAtlas: () => textureAtlas.getTextureAtlas(),
    getPixelSize: () => textureAtlas.getPixelSize(),
    getBlockFlags: () => ({ opaque: false }),
    getBlockProperties: () => null,
    getDefaultBlockProperties: () => null,
  };
  return Object.assign(resources, { addFrame });
}
