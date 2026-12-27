export type Color = [red: number, green: number, blue: number];

/** The colour in a number such as 0xff8800. */
export function rgb(n: number): Color {
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

const clamp = (n: number) => Math.max(0, Math.min(1, n));

export const GRASS: Color = [124 / 255, 189 / 255, 107 / 255];
const spruce = rgb(6396257);
const birch = rgb(8431445);
const foliage = rgb(4764952);
const water = rgb(4159204);
const lily_pad = rgb(2129968);

const redstone = (power: number): Color => {
  const a = power / 15;
  const r = a * 0.6 + (a > 0 ? 0.4 : 0.3);
  const g = clamp(a * a * 0.7 - 0.5);
  const b = clamp(a * a * 0.6 - 0.7);
  return [r, g, b];
};

const stem = (age: number): Color => {
  return [age / 8, 1 - age / 32, age / 64];
};

/** The colours that the game gives to grey textures. */
export const BlockColors: {
  [key: string]: (props: Record<string, string>) => Color;
} = {
  large_fern: () => GRASS,
  tall_grass: () => GRASS,
  grass_block: () => GRASS,
  fern: () => GRASS,
  grass: () => GRASS, // this is removed in versions since 1.20.3-pre1
  short_grass: () => GRASS,
  potted_fern: () => GRASS,
  pink_petals: () => GRASS,
  wildflowers: () => GRASS,
  bush: () => GRASS,
  spruce_leaves: () => spruce,
  birch_leaves: () => birch,
  oak_leaves: () => foliage,
  jungle_leaves: () => foliage,
  acacia_leaves: () => foliage,
  dark_oak_leaves: () => foliage,
  vine: () => foliage,
  mangrove_leaves: () => foliage,
  water: () => water,
  bubble_column: () => water,
  cauldron: () => water, // this is removed in versions since 20w45a
  water_cauldron: () => water,
  redstone_wire: (props) => redstone(parseInt(props.power ?? "0")),
  sugar_cane: () => GRASS,
  attached_melon_stem: () => stem(7),
  attached_pumpkin_stem: () => stem(7),
  melon_stem: (props) => stem(parseInt(props.age ?? "0")),
  pumpkin_stem: (props) => stem(parseInt(props.age ?? "0")),
  lily_pad: () => lily_pad,
};

export const DYES: Record<string, Color> = {
  white: rgb(16383998),
  orange: rgb(16351261),
  magenta: rgb(13061821),
  light_blue: rgb(3847130),
  yellow: rgb(16701501),
  lime: rgb(8439583),
  pink: rgb(15961002),
  gray: rgb(4673362),
  light_gray: rgb(10329495),
  cyan: rgb(1481884),
  purple: rgb(8991416),
  blue: rgb(3949738),
  brown: rgb(8606770),
  green: rgb(6192150),
  red: rgb(11546150),
  black: rgb(1908001),
};
