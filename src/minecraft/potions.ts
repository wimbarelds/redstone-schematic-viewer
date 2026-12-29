// The potions of the game. They are all the same few items, which only differ by what is in them.
export const POTION_ITEMS = new Set([
  "potion",
  "splash_potion",
  "lingering_potion",
  "tipped_arrow",
]);

interface Potion {
  /** What the name of the item ends with. */
  of?: string;
  color: number;
}

const WATER = 0x385dc6;
/** What each is called, its colour, and whether there is a long and a strong one. */
const EFFECTS: Array<[id: string, of: string, color: number, others?: "long" | "strong" | "both"]> =
  [
    ["fire_resistance", "Fire Resistance", 0xff9900, "long"],
    // This one is new, and its own colour is not known here yet.
    ["freezing", "Freezing", WATER, "long"],
    ["harming", "Harming", 0xa9656a, "strong"],
    ["healing", "Healing", 0xf82423, "strong"],
    ["infested", "Infestation", 0x8c9b8c],
    ["invisibility", "Invisibility", 0xf6f6f6, "long"],
    ["leaping", "Leaping", 0xfdff84, "both"],
    ["luck", "Luck", 0x59c106],
    ["night_vision", "Night Vision", 0xc2ff66, "long"],
    ["oozing", "Oozing", 0x99ffa3],
    ["poison", "Poison", 0x87a363, "both"],
    ["regeneration", "Regeneration", 0xcd5cab, "both"],
    ["slow_falling", "Slow Falling", 0xf3cfb9, "long"],
    ["slowness", "Slowness", 0x8bafe0, "both"],
    ["strength", "Strength", 0xffc700, "both"],
    ["swiftness", "Swiftness", 0x33ebff, "both"],
    ["turtle_master", "the Turtle Master", 0x8d82e6, "both"],
    ["water_breathing", "Water Breathing", 0x98dac0, "long"],
    ["weakness", "Weakness", 0x484d48, "long"],
    ["weaving", "Weaving", 0x78695a],
    ["wind_charged", "Wind Charging", 0xbdc9ff],
  ];

const POTIONS = new Map<string, Potion>([
  ...["water", "awkward", "mundane", "thick"].map((id): [string, Potion] => [id, { color: WATER }]),
  ...EFFECTS.flatMap(([id, of, color, others]) =>
    [
      id,
      ...(others === "long" || others === "both" ? [`long_${id}`] : []),
      ...(others === "strong" || others === "both" ? [`strong_${id}`] : []),
    ].map((each): [string, Potion] => [each, { of, color }]),
  ),
]);

export const isPotion = (id: string) => POTIONS.has(id);
export const allPotions = () => [...POTIONS.keys()].sort();
export const potionColor = (id: string) => POTIONS.get(id)?.color;

/** The words around "Potion", and what the arrow is called. */
const TITLES: Record<string, string> = {
  potion: "Potion",
  splash_potion: "Splash Potion",
  lingering_potion: "Lingering Potion",
  tipped_arrow: "Arrow",
};

/**
 * The title of an item with a potion in it, such as "Splash Potion of Infestation". The game does not say in there
 * which ones are long or strong, but this does.
 */
export function potionTitle(item: string, potion: string): string {
  const title = TITLES[item] ?? "";
  const isArrow = item === "tipped_arrow";
  const of = POTIONS.get(potion)?.of;
  const kind = potion.match(/^(long|strong)_/)?.[1];
  if (of) return `${title} of ${of}${kind ? ` (${kind})` : ""}`;
  if (potion === "water")
    return isArrow ? "Arrow of Splashing" : title.replace("Potion", "Water Bottle");
  return isArrow ? "Tipped Arrow" : `${potion.charAt(0).toUpperCase()}${potion.slice(1)} ${title}`;
}
