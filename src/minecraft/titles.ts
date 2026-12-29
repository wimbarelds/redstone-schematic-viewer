// The titles that items have in the game, such as "Block of Redstone" for redstone_block, and what they are titles of.
import { allItemIds, isItem, type Stack } from "./items";
import { allPotions, isPotion, POTION_ITEMS, potionTitle } from "./potions";

export type Item = Omit<Stack, "count">;

/** Titles that do not follow from the id. These are for version 26.4 of the game. */
const TITLES: Record<string, string> = {
  bamboo_chest_raft: "Bamboo Raft with Chest",
  beef: "Raw Beef",
  chicken: "Raw Chicken",
  cod: "Raw Cod",
  comparator: "Redstone Comparator",
  cooked_beef: "Steak",
  deepslate_lapis_ore: "Deepslate Lapis Lazuli Ore",
  disc_fragment_5: "Disc Fragment",
  dragon_breath: "Dragon's Breath",
  ender_eye: "Eye of Ender",
  experience_bottle: "Bottle o' Enchanting",
  filled_map: "Map",
  hay_block: "Hay Bale",
  jack_o_lantern: "Jack o'Lantern",
  jigsaw: "Jigsaw Block",
  lapis_block: "Block of Lapis Lazuli",
  lapis_ore: "Lapis Lazuli Ore",
  leather_chestplate: "Leather Tunic",
  leather_helmet: "Leather Cap",
  leather_leggings: "Leather Pants",
  map: "Empty Map",
  mutton: "Raw Mutton",
  porkchop: "Raw Porkchop",
  quartz: "Nether Quartz",
  rabbit: "Raw Rabbit",
  rabbit_foot: "Rabbit's Foot",
  redstone: "Redstone Dust",
  repeater: "Redstone Repeater",
  salmon: "Raw Salmon",
  slime_ball: "Slimeball",
  smooth_quartz: "Smooth Quartz Block",
  spawner: "Monster Spawner",
  tnt: "TNT",
  tnt_minecart: "Minecart with TNT",
  turtle_helmet: "Turtle Shell",
  vine: "Vines",
  waxed_copper_block: "Waxed Block of Copper",
  writable_book: "Book and Quill",
};

const SMALL_WORDS = new Set(["a", "and", "of", "on", "the", "with"]);
const words = (id: string) =>
  id
    .split("_")
    .map((word, i) =>
      i && SMALL_WORDS.has(word) ? word : word.charAt(0).toUpperCase() + word.slice(1),
    )
    .join(" ");

/** What a "Block of" is made of. Other blocks, such as a honey_block, are called what their id says. */
const PRECIOUS =
  /^((?:raw_)?(?:copper|gold|iron)|amethyst|(?:stripped_)?bamboo|coal|diamond|emerald|netherite|quartz|redstone|resin)_block$/;
const CREATURES = /^(axolotl|cod|pufferfish|salmon|sulfur_cube|tadpole|tropical_fish)_bucket$/;
const PATTERNS = /^(creeper|flow|flower|globe|guster|mojang|piglin|skull)_banner_pattern$/;

/** The title of an item, with what is in it if that is a potion. */
export function itemTitle(id: string, potion?: string): string {
  if (potion) return potionTitle(id, potion);
  if (TITLES[id]) return TITLES[id];
  if (id.endsWith("_smithing_template")) return "Smithing Template";
  if (id.startsWith("music_disc_")) return "Music Disc";
  if (PATTERNS.test(id)) return "Banner Pattern";
  const material = id.match(PRECIOUS)?.[1];
  if (material) return `Block of ${words(material)}`;
  const creature = id.match(CREATURES)?.[1];
  if (creature) return `Bucket of ${words(creature)}`;
  const boat = id.match(/^(.+)_chest_boat$/)?.[1];
  if (boat) return `${words(boat)} Boat with Chest`;
  const load = id.match(/^(.+)_minecart$/)?.[1];
  return load ? `Minecart with ${words(load)}` : words(id);
}

export const writeItem = ({ id, potion }: Item) =>
  potion ? `${id}[potion_contents=${potion}]` : id;

let cached: Map<string, Item[]> | undefined;
/** Every item by its title in small letters. Some share theirs, such as all music discs. */
function byTitle(): Map<string, Item[]> {
  if (cached) return cached;
  cached = new Map();
  for (const id of allItemIds()) {
    const title = itemTitle(id).toLowerCase();
    cached.set(title, [...(cached.get(title) ?? []), { id }]);
  }
  for (const id of POTION_ITEMS)
    for (const potion of allPotions()) {
      const title = itemTitle(id, potion).toLowerCase();
      if (!cached.has(title)) cached.set(title, [{ id, potion }]);
    }
  return cached;
}

/** The items that a title says enough about to know which it is. */
export const titledItems = (): Item[] =>
  [...byTitle().values()].filter((items) => items.length === 1).flat();

/** Reads an item by its id, such as splash_potion[potion_contents=infested], or says what is wrong. */
export function readId(text: string, isKnown = isItem): Item | string {
  const m = text.match(/^(?:minecraft:)?([a-z0-9_]+)(?:\[(.*)\])?$/);
  const [, id = "", contents] = m ?? [];
  if (!m || !isKnown(id)) return `"${m ? id : text}" is not a Minecraft item id.`;
  if (contents === undefined) return { id };
  if (!POTION_ITEMS.has(id)) return `Only potions and tipped arrows take [...], and not "${id}".`;
  const potion = contents.match(/^potion_contents=(?:minecraft:)?([a-z0-9_]+)$/)?.[1];
  if (!potion) return `What is in a potion is written as ${id}[potion_contents=infested].`;
  return isPotion(potion) ? { id, potion } : `"${potion}" is not a potion.`;
}

/** Reads an item by its title, in capitals or not, or says what is wrong. */
export function readTitle(text: string): Item | string {
  const [item, ...others] = byTitle().get(text.trim().toLowerCase()) ?? [];
  if (!item) return `There is no item called "${text}".`;
  if (!others.length) return item;
  return `There are ${others.length + 1} items called "${text}". Use the id of one, such as ${item.id}.`;
}

/** Reads an item by either of those. */
export function readItem(text: string, isKnown = isItem): Item | string {
  const item = readId(text, isKnown);
  if (typeof item !== "string" || !/[A-Z ']/.test(text) || text.includes("[")) return item;
  return readTitle(text);
}

/** A text such as "redstone:5" without its quantity, and that quantity. */
export function splitQuantity(text: string): [item: string, quantity?: string] {
  const [, item = text, quantity] = text.match(/^(.*):(\d+)$/) ?? [];
  return [item, quantity];
}

/** What id`...` or item`...` stands for: the item as it is written between quotes. */
export function readTagged(tag: string, text: string): { value: string } | { error: string } {
  if (tag !== "id" && tag !== "item")
    return { error: "Only id`...` and item`...` have text between backticks." };
  const [name, quantity] = splitQuantity(text);
  const item = tag === "id" ? readId(name) : readTitle(name);
  if (typeof item !== "string")
    return { value: writeItem(item) + (quantity ? `:${quantity}` : "") };
  if (text.includes("${"))
    return {
      error: 'Nothing is filled in between backticks. Join strings, as in color + "_wool".',
    };
  const other = tag === "id" ? readTitle(name) : readId(name);
  if (typeof other === "string") return { error: item };
  return {
    error: `${item} Did you mean ${tag === "id" ? `item\`${name}\`` : `id\`${name}\``}?`,
  };
}
