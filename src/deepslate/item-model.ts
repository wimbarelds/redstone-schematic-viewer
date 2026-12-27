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
const ANSWERS: Record<string, string> = {
  main_hand: "right",
  display_context: "gui",
  charge_type: "none",
};

const plain = (name: string | undefined) => name?.replace(/^minecraft:/, "") ?? "";

export function itemQuads(json: Json | undefined, resources: Atlas & BlockModels): Quad[] {
  switch (plain(json?.type)) {
    case "model": {
      const model = resources.getBlockModel(Identifier.parse(json!.model));
      if (!model) return [];
      const tints: Json[] = json!.tints ?? [];
      const quads = model.quads(resources, {}, (i) => (tints[i] ? tintOf(tints[i]) : [1, 1, 1]));
      return transformed(quads, model.slotTransform());
    }
    case "composite":
      return json!.models.flatMap((model: Json) => itemQuads(model, resources));
    case "condition":
      return itemQuads(json!.on_false, resources);
    case "select": {
      const answer = ANSWERS[plain(json!.property)];
      const found = json!.cases.find(({ when }: Json) => [when].flat().includes(answer));
      return itemQuads(found?.model ?? json!.fallback, resources);
    }
    case "range_dispatch": {
      const reached = json!.entries.filter(({ threshold }: Json) => threshold <= 0);
      reached.sort((a: Json, b: Json) => a.threshold - b.threshold);
      return itemQuads(reached.at(-1)?.model ?? json!.fallback, resources);
    }
    case "special": {
      const base = resources.getBlockModel(Identifier.parse(json!.base));
      return base ? transformed(specialItem(json!.model, resources), base.slotTransform()) : [];
    }
    default:
      return [];
  }
}

function tintOf({ type, value, default: standard }: Json): Color {
  if (plain(type) === "grass") return GRASS;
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
