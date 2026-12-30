// What is drawn here as one made-up block, such as half a double chest, as the block that the game has for it.
import type { PlacedBlock } from "./blocks";
import { CARTS } from "./models/carts";
import { doubleChestId } from "./models/chests";
import { FRAMES } from "./models/frames";
import { MOBS } from "./models/mobs";
import { blockstateSchema } from "./resources";

export interface GameBlock {
  id: string;
  properties: Record<string, string>;
}

/** Every state that a block has in the game, by name, also the ones that are not written. */
export function allStates({ id, properties }: GameBlock): Record<string, string> {
  const { properties: known, defaults } = blockstateSchema(id);
  return Object.fromEntries(
    [...known.keys()]
      .sort()
      .map((name) => [name, properties[name] ?? defaults[name]] as const)
      .filter((state): state is [string, string] => state[1] !== undefined),
  );
}

/** The block itself, or undefined for what is not a block in the game: a mob, a minecart or an item frame. */
export function gameBlock({ id, properties, cell }: PlacedBlock): GameBlock | undefined {
  // The rail that a minecart stands on.
  if (CARTS.has(id)) return cell.cart && { id: cell.id, properties };
  if (MOBS.has(id) || FRAMES.has(id)) return;
  const half = (["left", "right"] as const).find((side) => doubleChestId(cell.id, side) === id);
  return half ? { id: cell.id, properties: { ...properties, type: half } } : { id, properties };
}
