// What a texture pack has to offer to be drawn.
import type { BlockDefinition } from "./block-definition";
import type { BlockModel } from "./block-model";
import type { Identifier } from "./identifier";

/** Where a texture is in the atlas: left, top, right and bottom, from 0 to 1. */
export type UV = [number, number, number, number];

export interface Atlas {
  getTextureAtlas(): ImageData;
  getTextureUV(texture: Identifier): UV;
  /** The size of one pixel, on the same scale as the UVs. */
  getPixelSize?(): number;
}

export interface BlockModels {
  getBlockModel(id: Identifier): BlockModel | null | undefined;
}

export interface BlockFlags {
  opaque?: boolean;
  semi_transparent?: boolean;
  self_culling?: boolean;
}

export interface Resources extends Atlas, BlockModels {
  getBlockDefinition(id: Identifier): BlockDefinition | null | undefined;
  getBlockFlags(id: Identifier): BlockFlags | null;
}
