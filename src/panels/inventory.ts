// An inventory, drawn as in game.
import type { Inventory } from "../minecraft/items";
import { escape } from "../ui/elements";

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
