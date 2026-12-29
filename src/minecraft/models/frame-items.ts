// How an item looks in an item frame: its picture with a thin edge, or for most blocks, a small block that is half sunk
// into the frame.
import definitions from "../../../mcmeta/summary/assets/item_definition/data.min.json";
import type { Color } from "../../deepslate/colors";
import { itemParts, itemTint, tintedLayers } from "../../deepslate/item-model";
import { potionColor } from "../potions";
import { FRAMES } from "./frames";

type Json = Record<string, any>;

export interface FrameItem {
  /** Elements for the model of a frame that hangs on the south wall of its cell. */
  elements: Json[];
  textures: Record<string, string>;
}

/** Whether a texture has something at a point, in sixteenths of its size. Undefined if there is no such texture. */
export type PixelsOf = (texture: string) => ((u: number, v: number) => boolean) | undefined;

/** A picture is shown at half its size and half a pixel thick, like the game does. */
const FRONT = 14.75;
const BACK = 15.25;

/** The colour of what is in a frame, for the layers that take one. */
export const frameTints: Record<string, (properties: Record<string, string>) => Color> =
  Object.fromEntries(
    [...FRAMES].map((id) => [
      id,
      ({ item = "", potion_contents: potion = "" }) =>
        itemTint((definitions as Json)[item]?.model, potionColor(potion)),
    ]),
  );

/** A layer of the picture of an item, with an edge along the outline of what is on it. */
function flatElements(
  filled: (u: number, v: number) => boolean,
  layer: number,
  isTinted = false,
): Json[] {
  const look = { texture: `#item${layer}`, ...(isTinted && { tintindex: layer }) };
  // Each next layer lies just in front of the one before.
  const front = FRONT - layer * 0.02;
  const elements: Json[] = [
    {
      from: [4, 4, front],
      to: [12, 12, BACK],
      faces: { north: { uv: [0, 0, 16, 16], ...look } },
    },
  ];
  const isFilled = (u: number, v: number) => u >= 0 && v >= 0 && u < 16 && v < 16 && filled(u, v);
  for (let v = 0; v < 16; v++) {
    for (let u = 0; u < 16; u++) {
      if (!isFilled(u, v)) continue;
      // The front faces north, so the left of the picture is in the east.
      const open = { up: [u, v - 1], down: [u, v + 1], east: [u - 1, v], west: [u + 1, v] };
      const sides = Object.entries(open).filter(([, [x, y]]) => !isFilled(x, y));
      if (!sides.length) continue;
      const face = { uv: [u + 0.1, v + 0.1, u + 0.9, v + 0.9], ...look };
      elements.push({
        from: [12 - (u + 1) / 2, 12 - (v + 1) / 2, front],
        to: [12 - u / 2, 12 - v / 2, BACK],
        faces: Object.fromEntries(sides.map(([side]) => [side, face])),
      });
    }
  }
  return elements;
}

/** A block in a frame is a quarter of its size, around this point. */
const SCALE = 0.25;
const CENTER = [8, 8, 15];

const path = (id: string) => id.replace(/^minecraft:/, "");
const shrink = (point: number[]) => point.map((v, axis) => CENTER[axis] + (v - 8) * SCALE);

/** The part of the texture that a face shows if its model does not say so: what is at the same place in the block. */
function defaultUv(side: string, [x0, y0, z0]: number[], [x1, y1, z1]: number[]) {
  if (side === "down") return [x0, 16 - z1, x1, 16 - z0];
  if (side === "up") return [x0, z0, x1, z1];
  if (side === "north") return [16 - x1, 16 - y1, 16 - x0, 16 - y0];
  if (side === "south") return [x0, 16 - y1, x1, 16 - y0];
  if (side === "west") return [z0, 16 - y1, z1, 16 - y0];
  return [16 - z1, 16 - y1, 16 - z0, 16 - y0];
}

function smallElement(element: Json): Json {
  const { from, to, rotation } = element;
  const faces = Object.entries(element.faces as Json).map(([side, face]) => {
    const { uv = defaultUv(side, from, to), rotation: turn, texture } = face;
    return [
      side,
      { uv, texture: "#item_" + texture.replace("#", ""), ...(turn && { rotation: turn }) },
    ];
  });
  return {
    from: shrink(from),
    to: shrink(to),
    ...(rotation && { rotation: { ...rotation, origin: shrink(rotation.origin) } }),
    faces: Object.fromEntries(faces),
  };
}

/** A block model with what it takes over from its parents. */
function wholeModel(id: string, models: Json): { elements?: Json[]; textures: Json } {
  const model = models[path(id)];
  if (!model) return { textures: {} };
  const parent = model.parent ? wholeModel(model.parent, models) : { textures: {} };
  return {
    elements: model.elements ?? parent.elements,
    textures: { ...parent.textures, ...model.textures },
  };
}

/** What to draw for an item, or undefined if there is neither a texture nor a model for it. */
export function frameItem(item: string, models: Json, pixelsOf: PixelsOf): FrameItem | undefined {
  const flat = (textures: string[], tinted: boolean[] = []) => {
    const layers = textures.map(pixelsOf);
    if (!layers.every((filled) => filled !== undefined)) return undefined;
    return {
      elements: layers.flatMap((filled, i) => flatElements(filled, i, tinted[i])),
      textures: Object.fromEntries(textures.map((texture, i) => [`item${i}`, texture])),
    };
  };
  // The game draws some items in code, and a bed is two blocks long: those have no small block here.
  const parts = itemParts((definitions as Json)[item]?.model, "fixed");
  const name = parts.length === 1 && !parts[0].base ? parts[0].model : "";
  const { elements, textures } = wholeModel(name, models);
  const pictures: string[] = [];
  for (let layer; (layer = textures[`layer${pictures.length}`]);)
    pictures.push(path(layer.sprite ?? layer));
  if (pictures.length) return flat(pictures, tintedLayers(parts[0]!));
  if (elements?.length)
    return {
      elements: elements.map(smallElement),
      textures: Object.fromEntries(
        Object.entries(textures).map(([key, value]) => {
          const texture: string = value?.sprite ?? value;
          return ["item_" + key, texture.startsWith("#") ? "#item_" + texture.slice(1) : texture];
        }),
      ),
    };
  return flat([`item/${item}`]) ?? flat([`block/${item}`]);
}
