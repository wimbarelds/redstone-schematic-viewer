// deepslate draws the sixteen dyed shulker boxes itself but has nothing for the undyed one, whose block model
// is empty. This is the same two boxes as deepslate's, with the undyed skin.

type Json = Record<string, any>;

const face = (uv: number[]) => ({ uv, texture: "#skin" });

export const shulkerModelName = "minecraft:block/undyed_shulker_box";

export const shulkerModel: Json = {
  textures: { skin: "minecraft:entity/shulker/shulker" },
  elements: [
    {
      from: [0, 0, 0],
      to: [16, 8, 16],
      faces: {
        north: face([4, 11, 8, 13]),
        east: face([0, 11, 4, 13]),
        south: face([12, 11, 16, 13]),
        west: face([8, 11, 12, 13]),
        up: face([8, 11, 4, 7]),
        down: face([12, 7, 8, 11]),
      },
    },
    {
      from: [0, 4, 0],
      to: [16, 16, 16],
      faces: {
        north: face([4, 4, 8, 7]),
        east: face([0, 4, 4, 7]),
        south: face([12, 4, 16, 7]),
        west: face([8, 4, 12, 7]),
        up: face([8, 4, 4, 0]),
        down: face([12, 0, 8, 4]),
      },
    },
  ],
};

export const shulkerDefinition: Json = { variants: { "": { model: shulkerModelName } } };
