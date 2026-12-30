// What a note says there is in a block: an inventory, drawn as in game, or the passengers of a boat.
import { tipHtml } from "../ui/tips";
import type { Inventory } from "../minecraft/items";
import { itemTitle } from "../minecraft/titles";
import { escape } from "../ui/elements";

/** The slots laid out as in game: 3×3 for nine, otherwise rows of up to nine. A crafter has its own look. */
export function inventoryHtml(
  inventory: Inventory,
  icon: (id: string, potion?: string) => string,
  crafter = false,
) {
  const columns = inventory.length === 9 ? 3 : Math.min(inventory.length, 9);
  const slots = inventory.map((stack) => {
    if (!stack) return `<span class="slot"></span>`;
    if (stack === "disabled")
      return `<span class="slot disabled" ${tipHtml("Disabled slot")}></span>`;
    const count = stack.count > 1 ? `<i>${Number(stack.count)}</i>` : "";
    const label = `${itemTitle(stack.id, stack.potion)} × ${Number(stack.count)}`;
    return `<span class="slot" ${tipHtml(label)}><img alt="${escape(label)}" src="${icon(stack.id, stack.potion)}">${count}</span>`;
  });
  const look = crafter || inventory.includes("disabled") ? "inventory crafter" : "inventory";
  return `<div class="${look}" data-tip-now style="--columns:${columns}">${slots.join("")}</div>`;
}

/** Who goes in a boat, the one in front first. */
export function passengersHtml(
  passengers: string[],
  boat: string,
  { head, icon }: { head: (mob: string) => string; icon: (id: string) => string },
) {
  const name = (id: string) => id.replaceAll("_", " ");
  const mobs = passengers.map((id) => `<img alt="" src="${head(id)}">`).join("");
  const label = `${passengers.map(name).join(" and ")} in ${name(boat)}`;
  const arrow = '<svg viewBox="0 0 16 16"><path d="M2 8h11M9 4l4 4-4 4"/></svg>';
  return `<div class="passengers" role="img" aria-label="${escape(label)}" ${tipHtml(label)}>${mobs}${arrow}<img alt="" src="${icon(boat)}"></div>`;
}
