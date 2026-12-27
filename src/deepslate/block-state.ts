import { Identifier } from "./identifier";

const ALWAYS_WET = new Set(
  ["water", "lava", "bubble_column", "kelp", "kelp_plant", "seagrass", "tall_seagrass"].map(
    (id) => `minecraft:${id}`,
  ),
);

/** A block with its properties. */
export class BlockState {
  readonly name: Identifier;
  readonly properties: Record<string, string>;

  constructor(name: string, properties: Record<string, string> = {}) {
    this.name = Identifier.parse(name);
    this.properties = properties;
  }

  isWaterlogged() {
    return ALWAYS_WET.has(this.name.toString()) || this.properties.waterlogged === "true";
  }
}
