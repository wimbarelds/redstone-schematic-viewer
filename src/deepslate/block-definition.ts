import { glMatrix, mat4 } from "gl-matrix";
import { BlockColors } from "./colors";
import { rotateCull, type Cull } from "./cull";
import { Identifier } from "./identifier";
import { transformed, type Quad } from "./quad";
import type { Atlas, BlockModels } from "./resources";

interface Variant {
  model: string;
  x?: number;
  y?: number;
  /** Whether its textures stay straight when it is turned, so that they run on from block to block. */
  uvlock?: boolean;
}

type Condition = { OR?: Condition[]; AND?: Condition[] } | Record<string, string>;

type Properties = Record<string, string>;

/** From pixels to blocks. */
const TO_BLOCKS = mat4.fromScaling(mat4.create(), [0.0625, 0.0625, 0.0625]);

/** Which models a block has, going by its properties. */
export class BlockDefinition {
  /** Of these, the first that fits is used. */
  readonly variants: Record<string, Variant | Variant[]> | undefined;
  /** And of these, all that fit. */
  readonly multipart: Array<{ when?: Condition; apply: Variant | Variant[] }> | undefined;

  constructor({ variants, multipart }: Pick<BlockDefinition, "variants" | "multipart">) {
    this.variants = variants;
    this.multipart = multipart;
  }

  static fromJson(json: Record<string, any>) {
    return new BlockDefinition({ variants: json.variants, multipart: json.multipart });
  }

  private variantsFor(properties: Properties): Variant[] {
    if (this.variants) {
      const key = Object.keys(this.variants).find((variant) => isVariant(variant, properties));
      return key === undefined ? [] : [first(this.variants[key])];
    }
    return (this.multipart ?? [])
      .filter(({ when }) => !when || isMet(when, properties))
      .map(({ apply }) => first(apply));
  }

  quads(id: Identifier, properties: Properties, resources: Atlas & BlockModels, cull: Cull) {
    const quads: Quad[] = [];
    const tint = BlockColors[id.path]?.(properties);
    for (const { model: name, x = 0, y = 0, uvlock } of this.variantsFor(properties)) {
      const model = resources.getBlockModel(Identifier.parse(name));
      if (!model) throw new Error(`Cannot find block model ${name}`);
      const turn = mat4.create();
      mat4.translate(turn, turn, [8, 8, 8]);
      mat4.rotateY(turn, turn, -glMatrix.toRadian(y));
      mat4.rotateX(turn, turn, -glMatrix.toRadian(x));
      mat4.translate(turn, turn, [-8, -8, -8]);
      const own = model.quads(
        resources,
        rotateCull(cull, x, y),
        tint && (() => tint),
        uvlock ? turn : undefined,
      );
      quads.push(...(x || y ? transformed(own, turn) : own));
    }
    return transformed(quads, TO_BLOCKS);
  }
}

/** Where the game picks one at random, this always takes the first. */
const first = (apply: Variant | Variant[]) => (Array.isArray(apply) ? apply[0] : apply);

const isVariant = (variant: string, properties: Properties) =>
  variant.split(",").every((part) => {
    const [name, value] = part.split("=");
    return properties[name] === value;
  });

function isMet(condition: Condition, properties: Properties): boolean {
  if (Array.isArray(condition.OR)) return condition.OR.some((one) => isMet(one, properties));
  if (Array.isArray(condition.AND)) return condition.AND.every((one) => isMet(one, properties));
  return Object.entries(condition as Properties).every(([name, values]) =>
    values.split("|").includes(properties[name]),
  );
}
