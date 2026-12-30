import { describe, expect, it } from "vite-plus/test";
import { inventoryHtml, passengersHtml } from "./inventory";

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

it("says what is in a potion", () => {
  const stack = { id: "splash_potion", count: 1, potion: "infested" };
  const html = inventoryHtml([stack], (id, potion) => `${id}-${potion}.png`);
  expect(html).toContain('data-tip="Splash Potion of Infestation × 1"');
  expect(html).toContain('src="splash_potion-infested.png"');
});

it("shows the heads of passengers in front of their boat, the first one first", () => {
  const icons = { head: (id: string) => `${id}-head.png`, icon: (id: string) => `${id}.png` };
  const html = passengersHtml(["zombie", "white_sheep"], "oak_boat", icons);
  const pictures = [...html.matchAll(/src="([^"]+)"/g)].map(([, src]) => src);
  expect(pictures).toEqual(["zombie-head.png", "white_sheep-head.png", "oak_boat.png"]);
  expect(html).toContain('aria-label="zombie and white sheep in oak boat"');
});
