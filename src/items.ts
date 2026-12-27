// Inventory icons: each item is drawn once with deepslate's item renderer and kept as an image.
import { escape } from "./elements";
import { Identifier, ItemModel, ItemRenderer, ItemStack, NbtString } from "deepslate";
import type { Resources } from "deepslate";
import definitions from "../mcmeta/summary/assets/item_definition/data.min.json";

export interface Stack {
  id: string;
  count: number;
}
/** One entry per slot; null is an empty slot, "disabled" one that a crafter has switched off. */
export type Inventory = Array<Stack | "disabled" | null>;

type Json = Record<string, any>;
const items = definitions as Json;

export const isItem = (id: string) => Object.hasOwn(items, id);

let cachedItemIds: string[] | null = null;
/** All valid Minecraft item IDs, sorted alphabetically. */
export function allItemIds(): string[] {
  return (cachedItemIds ??= Object.keys(items).sort());
}

export function itemIcons(resources: Resources) {
  const models = new Map<string, ItemModel>();
  const itemResources = {
    ...resources,
    getItemModel(id: Identifier) {
      let model = models.get(id.path);
      if (!model && isItem(id.path)) {
        model = ItemModel.fromJson(items[id.path].model);
        models.set(id.path, model);
      }
      return model ?? null;
    },
    getItemComponents: (id: Identifier) =>
      new Map([["minecraft:item_model", new NbtString(id.toString())]]),
  };

  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const gl = canvas.getContext("webgl")!;
  let renderer: ItemRenderer | undefined;
  const cache = new Map<string, string>();

  return (id: string) => {
    let url = cache.get(id);
    if (url === undefined) {
      const stack = new ItemStack(Identifier.create(id), 1);
      const context = { display_context: "gui" } as const;
      if (renderer) renderer.setItem(stack, context);
      else renderer = new ItemRenderer(gl, stack, itemResources, context);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      renderer.drawItem();
      url = canvas.toDataURL();
      cache.set(id, url);
    }
    return url;
  };
}

/** The slots laid out as in game: 3×3 for nine, otherwise rows of up to nine. A crafter has its own look. */
export function inventoryHtml(inventory: Inventory, icon: (id: string) => string, crafter = false) {
  const columns = inventory.length === 9 ? 3 : Math.min(inventory.length, 9);
  const slots = inventory.map((stack) => {
    if (!stack) return `<span class="slot"></span>`;
    if (stack === "disabled") return `<span class="slot disabled" title="disabled slot"></span>`;
    const count = stack.count > 1 ? `<i>${Number(stack.count)}</i>` : "";
    const label = `${escape(stack.id)} × ${Number(stack.count)}`;
    return `<span class="slot" title="${label}"><img alt="${label}" src="${icon(stack.id)}">${count}</span>`;
  });
  const look = crafter || inventory.includes("disabled") ? "inventory crafter" : "inventory";
  return `<div class="${look}" style="--columns:${columns}">${slots.join("")}</div>`;
}
