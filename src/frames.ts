// Item frames are entities in game, so deepslate has no model for them mounted on a wall. Each frame, with the item
// in it, is registered as a block model of its own: see addFrame in resources.ts.
import type { Cell } from "./parser";

type Json = Record<string, any>;

export const FRAMES = new Set(["item_frame", "glow_item_frame"]);

export interface Frame {
  id: string;
  dir: string;
  /** The item shown inside, or "" for an empty frame. */
  item: string;
}

/** The frame a cell holds: either the cell itself, or one sharing it, written after a "+". */
export function frameOf(cell: Cell): Frame | undefined {
  if (cell.frame) return cell.frame;
  if (FRAMES.has(cell.id))
    return { id: cell.id, dir: cell.dir || "s", item: cell.setting.slice(1) };
}

/** The frame is modelled hanging on the south wall of its cell, facing north. */
export function frameModel(frame: string, item: string, template: Json[], texture?: string): Json {
  const elements = [...template];
  if (texture)
    elements.push({
      from: [4, 4, 15.1],
      to: [12, 12, 15.5],
      faces: { north: { uv: [0, 0, 16, 16], texture: "#item" } },
    });
  return {
    textures: {
      wood: "minecraft:block/birch_planks",
      back: `minecraft:block/${frame}`,
      ...(texture && { item: `minecraft:${texture}` }),
    },
    elements,
  };
}

const TURNS: Record<string, Json> = {
  north: {},
  east: { y: 90 },
  south: { y: 180 },
  west: { y: 270 },
  up: { x: 270 },
  down: { x: 90 },
};

/** One variant for each way the frame can face. */
export function frameVariants(model: string, item: string): Record<string, Json> {
  return Object.fromEntries(
    Object.entries(TURNS).map(([facing, turn]) => [
      `facing=${facing},item=${item}`,
      { model, ...turn },
    ]),
  );
}
