import { describe, expect, it } from "vite-plus/test";
import { inventoryHtml } from "./inventory";

describe("inventoryHtml", () => {
  const html = (inventory: Parameters<typeof inventoryHtml>[0], crafter?: boolean) =>
    inventoryHtml(inventory, (id) => `${id}.png`, crafter);

  it("draws crafter slots only for a crafter, or when a slot is switched off", () => {
    expect(html([null, null])).toContain('class="inventory"');
    expect(html([null, null], true)).toContain('class="inventory crafter"');
    expect(html([null, "disabled"])).toContain('class="inventory crafter"');
  });

  it("tells empty, filled and disabled slots apart", () => {
    const slots = html([null, "disabled", { id: "iron_nugget", count: 8 }]);
    expect(slots.match(/class="slot"/g)).toHaveLength(2);
    expect(slots.match(/class="slot disabled"/g)).toHaveLength(1);
    expect(slots).toContain('src="iron_nugget.png"');
    expect(slots).toContain("<i>8</i>");
  });
});
