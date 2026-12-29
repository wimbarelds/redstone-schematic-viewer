import { expect, test } from "vite-plus/test";
import { allItemIds } from "./items";
import { itemTitle, readItem, readTagged, readTitle, titledItems } from "./titles";

test("items are called what the game calls them", () => {
  const titles = {
    stone_bricks: "Stone Bricks",
    redstone: "Redstone Dust",
    redstone_block: "Block of Redstone",
    raw_iron_block: "Block of Raw Iron",
    honey_block: "Honey Block",
    hopper_minecart: "Minecart with Hopper",
    pale_oak_chest_boat: "Pale Oak Boat with Chest",
    salmon_bucket: "Bucket of Salmon",
    lava_bucket: "Lava Bucket",
    jack_o_lantern: "Jack o'Lantern",
    carrot_on_a_stick: "Carrot on a Stick",
  };
  for (const [id, title] of Object.entries(titles)) {
    expect(itemTitle(id)).toBe(title);
    expect(readTitle(title.toUpperCase())).toEqual({ id });
  }
  expect(itemTitle("potion", "water")).toBe("Water Bottle");
  expect(itemTitle("splash_potion", "awkward")).toBe("Awkward Splash Potion");
  expect(itemTitle("tipped_arrow", "strong_healing")).toBe("Arrow of Healing (strong)");
});

test("every title that is suggested leads back to its item", () => {
  const items = titledItems();
  expect(items.length).toBeGreaterThan(allItemIds().length);
  for (const item of items) expect(readTitle(itemTitle(item.id, item.potion))).toEqual(item);
});

test("an item can be read by its id or title, and says what is wrong", () => {
  const infested = { id: "splash_potion", potion: "infested" };
  expect(readItem("splash_potion[potion_contents=infested]")).toEqual(infested);
  expect(readItem("Splash Potion of Infestation")).toEqual(infested);
  expect(readItem("potion")).toEqual({ id: "potion" });
  expect(readItem("Splash Potion of Infests")).toMatch(/no item called/);
  expect(readItem("Music Disc")).toMatch(/There are \d+ items called .* such as music_disc_11/);
  expect(readTagged("id", "hay_block:41")).toEqual({ value: "hay_block:41" });
  expect(readTagged("item", "Hay Bale:41")).toEqual({ value: "hay_block:41" });
  const error = (tag: string, text: string) => Object.values(readTagged(tag, text))[0];
  expect(error("id", "Hay Bale")).toMatch(/Did you mean item`Hay Bale`\?/);
  expect(error("item", "hay_block")).toMatch(/Did you mean id`hay_block`\?/);
  expect(error("id", "${color}_wool")).toMatch(/Join strings/);
  expect(error("foo", "stick")).toMatch(/Only id/);
});
