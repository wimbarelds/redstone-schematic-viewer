// The blocks to choose from, in groups like those of the creative inventory of the game.
export interface BlockGroup {
  name: string;
  /** The block on its tab. */
  icon: string;
  blocks: string[];
}

const words = (list: string) => list.trim().split(/\s+/);

/** In the order of the game, which puts what belongs together side by side. */
const REDSTONE = words(`
  redstone_wire redstone_torch redstone_block repeater comparator target waxed_copper_bulb
  copper_bulb waxed_exposed_copper_bulb waxed_weathered_copper_bulb waxed_oxidized_copper_bulb
  lever stone_button oak_button stone_pressure_plate oak_pressure_plate
  light_weighted_pressure_plate heavy_weighted_pressure_plate sculk_sensor
  calibrated_sculk_sensor sculk_shrieker amethyst_block white_wool tripwire_hook tripwire string
  lectern daylight_detector lightning_rod piston sticky_piston slime_block honey_block dispenser
  dropper crafter hopper chest copper_chest barrel chiseled_bookshelf furnace trapped_chest
  jukebox decorated_pot observer note_block composter cauldron rail powered_rail detector_rail
  activator_rail minecart hopper_minecart chest_minecart furnace_minecart tnt_minecart oak_door
  iron_door oak_fence_gate oak_trapdoor iron_trapdoor copper_trapdoor tnt redstone_lamp bell
  big_dripleaf armor_stand redstone_ore
`);

const COLOURED =
  /^(white|orange|magenta|light_blue|yellow|lime|pink|gray|light_gray|cyan|purple|blue|brown|green|red|black)_(?!mushroom|tulip|sand|ice|nether|sandstone)/;

/** Whole names. */
const FUNCTIONAL = new RegExp(
  `^(?:${words(String.raw`
  torch soul_torch lantern soul_lantern chain iron_chain end_rod sea_lantern glowstone
  shroomlight \w*froglight crying_obsidian glow_lichen magma_block crafting_table stonecutter
  cartography_table fletching_table smithing_table grindstone loom furnace smoker blast_furnace
  campfire soul_campfire \w*anvil composter note_block jukebox enchanting_table end_crystal
  brewing_stand \w*cauldron bell beacon conduit lodestone ladder scaffolding bee_nest beehive
  suspicious_\w+ \w*lightning_rod flower_pot potted_\w+ decorated_pot armor_stand \w*item_frame
  \w*bookshelf lectern \w*_sign \w*chest barrel ender_chest respawn_anchor \w+_skull \w+_head
  dragon_egg end_portal_frame infested_\w+ \w*_bed \w*candle \w*shulker_box \w*_banner
  \w*campfire spawner trial_spawner vault water lava powder_snow
`).join("|")})$`,
);

/** What names end in, from the start of a word. */
const NATURAL = new RegExp(
  `(?:^|_)(?:${words(String.raw`
  grass_block podzol mycelium dirt dirt_path farmland mud clay gravel sand ice snow snow_block
  moss\w* pale_moss\w* sapling leaves ore log stem hyphae mushroom mushroom_block mushroom_stem
  roots propagule azalea flower tulip orchid allium bluet daisy cornflower lily_of_the_valley
  torchflower cactus\w* rose dandelion poppy bush fern grass seagrass kelp\w* vines\w* vine
  sugar_cane bamboo crop wheat carrots potatoes beetroots melon pumpkin\w* jack_o_lantern
  hay_block bee_nest honeycomb_block froglight sponge coral\w* sea_pickle dripstone\w*
  dripleaf\w* spore_blossom lily_pad cobweb bedrock obsidian calcite tuff magma_block soul_sand
  soul_soil nylium netherrack bone_block sculk\w* amethyst\w* cluster bud eyeblossom petals
  peony lilac sunflower pitcher\w* cocoa nether_wart\w* eggs? frogspawn creaking_heart
  resin_clump
`).join("|")})$`,
);

/** What the game puts there by itself, or what is a way to place another block. */
const LEFT_OUT = [
  /^(?:potted_|infested_|cave_air|void_air|attached_|wall_)/,
  /_wall_(?:banner|sign|head|skull|fan|torch|hanging_sign)$/,
  /^(?:air|piston_head|moving_piston|redstone_wall_torch|wall_torch)$/,
];

const LIQUIDS = ["water", "lava"];

export function groupBlocks(
  all: readonly string[],
  itemOf: (id: string) => string | undefined,
): BlockGroup[] {
  const blocks = all.filter(
    (id) => (itemOf(id) || LIQUIDS.includes(id)) && !LEFT_OUT.some((names) => names.test(id)),
  );
  const known = new Set(blocks);
  const coloured = blocks.filter((id) => COLOURED.test(id));
  const functional = blocks.filter((id) => !COLOURED.test(id) && FUNCTIONAL.test(id));
  const grouped = new Set([...coloured, ...functional]);
  const natural = blocks.filter((id) => !grouped.has(id) && NATURAL.test(id));
  for (const id of natural) grouped.add(id);
  return [
    { name: "Building", icon: "smooth_stone", blocks: blocks.filter((id) => !grouped.has(id)) },
    { name: "Coloured", icon: "cyan_wool", blocks: coloured },
    { name: "Natural", icon: "grass_block", blocks: natural },
    { name: "Functional", icon: "crafting_table", blocks: functional },
    { name: "Redstone", icon: "redstone_wire", blocks: REDSTONE.filter((id) => known.has(id)) },
  ];
}

/** Finds blocks by words of their id or name, with those that start with it first. */
export function searchBlocks(
  groups: BlockGroup[],
  query: string,
  titleOf: (id: string) => string,
): string[] {
  const text = query.trim().toLowerCase();
  const parts = words(text);
  const place = (id: string) => {
    const at = titleOf(id).toLowerCase().indexOf(text);
    return at < 0 ? Infinity : at;
  };
  return [...new Set(groups.flatMap(({ blocks }) => blocks))]
    .filter((id) => {
      const names = `${id} ${titleOf(id).toLowerCase()}`;
      return parts.every((part) => names.includes(part));
    })
    .sort((a, b) => place(a) - place(b) || a.length - b.length);
}
