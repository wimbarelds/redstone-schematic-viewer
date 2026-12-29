// The boxes that the game uses for entities, which it shows with F3 + B. They are what a dispenser with shears or a
// hopper looks at, and differ from how the entity looks.
import type { PlacedBlock } from "../minecraft/blocks";
import { CARTS } from "../minecraft/models/carts";
import type { Box } from "./note-marks";
import { MOBS, mobOffset, mobSize } from "../minecraft/models/mobs";

const PIXEL = 1 / 16;

/** The hitbox of the mob or minecart in this block, if it is one. */
export function hitboxOf({ id, pos, properties }: Pick<PlacedBlock, "id" | "pos" | "properties">) {
  const boxAt = (width: number, height: number, [east, lift, south] = [0, 0, 0]): Box => {
    const [x, y, z] = [pos[0] + 0.5 + east, pos[1] + lift, pos[2] + 0.5 + south];
    return [
      [x - width / 2, y, z - width / 2],
      [x + width / 2, y + height, z + width / 2],
    ];
  };
  if (MOBS.has(id)) return boxAt(...mobSize(id), mobOffset(properties));
  if (!CARTS.has(id)) return undefined;
  if (!properties.rail || properties.rail === "none") return boxAt(0.98, 0.7);
  // On a rail a cart floats a pixel up, and in the middle of a slope half a block more.
  const lift = PIXEL + (properties.shape?.startsWith("ascending") ? 0.5 : 0);
  return boxAt(0.98, 0.7, [0, lift, 0]);
}
