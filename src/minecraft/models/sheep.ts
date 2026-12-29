// A sheep of each colour, such as lime_sheep.
import { box, mobDefinition, mobModels } from "./mob-model";
import type { Json, Part, Sheet, Vec } from "./mob-model";

type Rgb = [number, number, number];

/** The colour of the wool, as the game draws it. */
const WOOL: Record<string, number> = {
  white: 0xe6e6e6,
  orange: 0xba6015,
  magenta: 0x953a8d,
  light_blue: 0x2b86a3,
  yellow: 0xbea22d,
  lime: 0x609517,
  pink: 0xb6687f,
  gray: 0x353b3d,
  light_gray: 0x757571,
  cyan: 0x107575,
  purple: 0x66258a,
  blue: 0x2d337f,
  brown: 0x623f25,
  green: 0x465d10,
  red: 0x84221c,
  black: 0x151518,
};

const colorOf = (id: string) => id.replace(/_sheep$/, "");
export const SHEEP = new Set(Object.keys(WOOL).map((color) => `${color}_sheep`));

export const sheepTints: Record<string, () => Rgb> = Object.fromEntries(
  [...SHEEP].map((id) => {
    const rgb = WOOL[colorOf(id)]!;
    const tint: Rgb = [(rgb >> 16) / 255, ((rgb >> 8) & 255) / 255, (rgb & 255) / 255];
    return [id, () => tint];
  }),
);

const legs = (height: number, y: number, grow = 0): Part[] =>
  [-5, 1].flatMap((x) =>
    [-7, 5].map((z) => ({
      skin: [0, 16] as [number, number],
      size: [4, height, 4] as Vec,
      from: [x, y, z] as Vec,
      grow,
    })),
  );

const body: Part = { skin: [28, 8], size: [8, 16, 6], from: [-4, 12, -8], lying: true };
const skin: Part[] = [{ skin: [0, 0], size: [6, 6, 8], from: [-3, 16, -14] }, body, ...legs(12, 0)];
const wool: Part[] = [
  { skin: [0, 0], size: [6, 6, 6], from: [-3, 16, -12], grow: 0.6 },
  { ...body, grow: 1.75 },
  ...legs(6, 6, 0.5),
];

const sheet: Sheet = [64, 32];
const base = skin.map((part) => box(part, sheet));
// The dyed hairs on the skin, which the game leaves out on white sheep. Just off the skin, to be drawn over it.
const undercoat = skin.map((part) => box({ ...part, grow: 0.02 }, sheet, "#undercoat", true));
const fleece = wool.map((part) => box(part, sheet, "#wool", true));

const textures = {
  skin: "minecraft:entity/sheep/sheep",
  undercoat: "minecraft:entity/sheep/sheep_wool_undercoat",
  wool: "minecraft:entity/sheep/sheep_wool",
};

/** The colours share a model, as the wool is tinted. */
export const sheepModels = [
  ...mobModels("white_sheep", textures, [...base, ...fleece], { head: [base[0], fleece[0]] }),
  ...mobModels("dyed_sheep", textures, [...base, ...undercoat, ...fleece], {
    head: [base[0], undercoat[0], fleece[0]],
  }),
];

export const sheepDefinitions = [...SHEEP].map((id): [string, Json] => [
  id,
  mobDefinition(id === "white_sheep" ? id : "dyed_sheep", ["head"]),
]);
