import type { Identifier } from "./identifier";
import type { Atlas, UV } from "./resources";

/** All textures in one square image, of which the first 16 by 16 pixels are for textures that are missing. */
export class TextureAtlas implements Atlas {
  private readonly image: ImageData;
  private readonly places: Record<string, UV>;

  constructor(image: ImageData, places: Record<string, UV>) {
    this.image = image;
    this.places = places;
  }

  getTextureAtlas() {
    return this.image;
  }

  getTextureUV(id: Identifier): UV {
    const missing = 16 / this.image.width;
    return this.places[id.toString()] ?? [0, 0, missing, missing];
  }

  getPixelSize() {
    return 1 / this.image.width;
  }
}
