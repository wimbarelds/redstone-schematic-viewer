// The models of items, always for a plain, new one that lies in a slot. That answers whatever a model asks: it is not
// damaged, selected or in use, and anything that is counted is at 0.
import { mat4 } from "gl-matrix";
import { GRASS, rgb, type Color } from "./colors";
import { Identifier } from "./identifier";
import { transformed, type Quad } from "./quad";
import type { Atlas, BlockModels } from "./resources";
import * as special from "./special-blocks";

type Json = Record<string, any>;

/** What a model that offers a choice is asked about, and the answer. Without one, it is its `fallback`. */
const ANSWERS: Record<string, string> = { main_hand: "right", charge_type: "none" };

const plain = (name: string | undefined) => name?.replace(/^minecraft:/, "") ?? "";

/** The models that an item consists of in a slot, or in a frame ("fixed"), once all choices are made. */
export function itemParts(json: Json | undefined, place: "gui" | "fixed" = "gui"): Json[] {
  switch (plain(json?.type)) {
    case "model":
    case "special":
      return [json!];
    case "composite":
      return json!.models.flatMap((model: Json) => itemParts(model, place));
    case "condition":
      return itemParts(json!.on_false, place);
    case "select": {
      const property = plain(json!.property);
      const answer = property === "display_context" ? place : ANSWERS[property];
      const found = json!.cases.find(({ when }: Json) => [when].flat().includes(answer));
      return itemParts(found?.model ?? json!.fallback, place);
    }
    case "range_dispatch": {
      const reached = json!.entries.filter(({ threshold }: Json) => threshold <= 0);
      reached.sort((a: Json, b: Json) => a.threshold - b.threshold);
      return itemParts(reached.at(-1)?.model ?? json!.fallback, place);
    }
    default:
      return [];
  }
}

/** The quads of an item in a slot, with the colour of what is in it if that is a potion. */
export function itemQuads(
  json: Json | undefined,
  resources: Atlas & BlockModels,
  potion?: number,
): Quad[] {
  return itemParts(json).flatMap((part) => {
    const model = resources.getBlockModel(Identifier.parse(part.base ?? part.model));
    if (!model) return [];
    const tints: Json[] = part.tints ?? [];
    const quads = part.base
      ? specialItem(part.model, resources)
      : model.quads(resources, {}, (i) => (tints[i] ? tintOf(tints[i], potion) : [1, 1, 1]));
    const matrix = model.slotTransform();
    // The foot of a bed is a block away from its head.
    const [x, y, z] = (!part.base && part.transformation?.translation) || [0, 0, 0];
    mat4.translate(matrix, matrix, [x * 16, y * 16, z * 16]);
    return transformed(quads, matrix);
  });
}

const isTinted = ({ type }: Json) => plain(type) !== "constant";

/** The layers of an item that have a colour of their own. */
export const tintedLayers = ({ tints = [] }: Json): boolean[] => tints.map(isTinted);

/** That colour, of which an item has one at most. */
export function itemTint(json: Json | undefined, potion?: number): Color {
  const tint = itemParts(json, "fixed")
    .flatMap(({ tints = [] }) => tints)
    .find(isTinted);
  return tint ? tintOf(tint, potion) : [1, 1, 1];
}

function tintOf({ type, value, default: standard }: Json, potion?: number): Color {
  if (plain(type) === "grass") return GRASS;
  if (plain(type) === "potion" && potion !== undefined) return rgb(potion);
  const color = plain(type) === "constant" ? value : standard;
  return Array.isArray(color) ? (color as Color) : rgb(color ?? 0);
}

/** Items that the game draws in code. */
function specialItem(json: Json, atlas: Atlas): Quad[] {
  const matrix = mat4.create();
  const texture = plain(json.texture);
  switch (plain(json.type)) {
    case "chest":
      mat4.translate(matrix, matrix, [8, 8, 8]);
      mat4.rotateY(matrix, matrix, Math.PI);
      mat4.translate(matrix, matrix, [-8, -8, -8]);
      return transformed(special.chest(texture, atlas), matrix);
    case "shulker_box":
      return special.shulkerBox(texture, atlas);
    case "banner":
      mat4.translate(matrix, matrix, [8, 24, 8]);
      mat4.rotateY(matrix, matrix, Math.PI);
      mat4.scale(matrix, matrix, [2 / 3, 2 / 3, 2 / 3]);
      mat4.translate(matrix, matrix, [-8, -24, -8]);
      return transformed(special.banner(json.color, atlas), matrix);
    case "head":
      return special.head(json.kind, atlas, texture || undefined);
    case "player_head":
      return special.head("player", atlas);
    case "conduit":
      return special.conduit(atlas);
    case "decorated_pot":
      return special.decoratedPot(atlas);
    case "shield":
      mat4.translate(matrix, matrix, [-3, 1, 0]);
      mat4.rotateX(matrix, matrix, (-10 * Math.PI) / 180);
      mat4.rotateY(matrix, matrix, (-10 * Math.PI) / 180);
      mat4.rotateZ(matrix, matrix, (-5 * Math.PI) / 180);
      return transformed(special.shield(atlas), matrix);
    case "copper_golem_statue": {
      const name = texture.replace(/^.*\//, "").replace(/\.png$/, "");
      mat4.translate(matrix, matrix, [8, 12, 8]);
      mat4.rotateY(matrix, matrix, Math.PI);
      mat4.rotateZ(matrix, matrix, Math.PI);
      mat4.translate(matrix, matrix, [-8, -12, -8]);
      return transformed(special.copperGolem(name, "standing", atlas), matrix);
    }
    default:
      return [];
  }
}
