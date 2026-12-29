// Inventory icons: each item is drawn once and kept as an image.
import { mat4 } from "gl-matrix";
import { itemQuads } from "../deepslate/item-model";
import { Renderer } from "../deepslate/renderer";
import type { Resources } from "../deepslate/resources";
import { potionColor } from "./potions";
import definitions from "../../mcmeta/summary/assets/item_definition/data.min.json";

export interface Stack {
  id: string;
  count: number;
  /** What is in a potion or on a tipped arrow, such as "infested": see potions.ts. */
  potion?: string;
}
/** One entry per slot; null is an empty slot, "disabled" one that a crafter has switched off. */
export type Inventory = Array<Stack | "disabled" | null>;

type Json = Record<string, any>;
const items = definitions as Json;

export const isItem = (id: string) => Object.hasOwn(items, id);

/** Blocks whose item has quite another name. */
const PLACED_BY: Record<string, string> = { redstone_wire: "redstone", tripwire: "string" };

/** The item that places a block, if there is one: for a wall torch, that is the torch. */
export function itemOfBlock(id: string): string | undefined {
  const item = PLACED_BY[id] ?? (isItem(id) ? id : id.replace("wall_", ""));
  return isItem(item) && item !== "air" ? item : undefined;
}

let cachedItemIds: string[] | null = null;
/** All valid Minecraft item IDs, sorted alphabetically. */
export function allItemIds(): string[] {
  return (cachedItemIds ??= Object.keys(items).sort());
}

/** Where the icons are drawn. A browser only allows so many of these, so all texture packs share it. */
let drawing: { canvas: HTMLCanvasElement; gl: WebGLRenderingContext } | undefined;
let lastRenderer: Renderer | undefined;
/** A slot is 16 pixels wide and high, and looked at from the front. */
const SLOT = mat4.ortho(mat4.create(), 0, 16, 0, 16, 0.1, 500);
const VIEW = mat4.fromTranslation(mat4.create(), [0, 0, -32]);

function startDrawing() {
  if (drawing) return drawing;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  return (drawing = { canvas, gl: canvas.getContext("webgl")! });
}

/** Gives the icon of an item, drawn with these resources. Only the newest of these functions can draw. */
export function itemIcons(resources: Resources) {
  const { canvas, gl } = startDrawing();
  lastRenderer?.dispose();
  lastRenderer = undefined;
  let renderer: Renderer | undefined;
  const cache = new Map<string, string>();

  return (id: string, potion = "") => {
    const key = `${id} ${potion}`;
    let url = cache.get(key);
    if (url === undefined) {
      lastRenderer = renderer ??= new Renderer(gl, resources);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      renderer.use(VIEW, SLOT);
      renderer.drawQuads(itemQuads(items[id]?.model, resources, potionColor(potion)));
      url = canvas.toDataURL();
      cache.set(key, url);
    }
    return url;
  };
}
