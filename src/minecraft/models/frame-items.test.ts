import { expect, test } from "vite-plus/test";
import models from "../../../mcmeta/summary/assets/model/data.min.json";
import { frameItem, frameTints } from "./frame-items";

/** Every texture has two pixels next to each other, in its top left corner. */
const pixelsOf = (texture: string) =>
  texture.includes("no_such") ? undefined : (u: number, v: number) => v === 0 && u < 2;
const look = (item: string) => frameItem(item, models, pixelsOf);

test("shows items flat, and blocks as small blocks sunk into the frame", () => {
  expect(look("magma_cream")?.textures).toEqual({ item0: "item/magma_cream" });
  expect(look("lever")?.textures).toEqual({ item0: "block/lever" });

  const froglight = look("ochre_froglight")!;
  expect(froglight.elements).toHaveLength(1);
  expect(froglight.elements[0]).toMatchObject({ from: [6, 6, 13], to: [10, 10, 17] });
  expect(froglight.elements[0].faces.north).toEqual({ uv: [0, 0, 16, 16], texture: "#item_north" });
  expect(froglight.textures.item_north).toBe("#item_side");
  expect(froglight.textures.item_side).toBe("minecraft:block/ochre_froglight_side");
});

test("gives the picture of an item a thin edge", () => {
  const [front, left, right, ...rest] = look("magma_cream")!.elements;
  expect(rest).toEqual([]);
  expect(Object.keys(front.faces)).toEqual(["north"]);
  expect(left).toMatchObject({ from: [11.5, 11.5, 14.75], to: [12, 12, 15.25] });
  expect(Object.keys(left.faces)).toEqual(["up", "down", "east"]);
  expect(Object.keys(right.faces)).toEqual(["up", "down", "west"]);
});

test("draws a bottle in front of the potion in it, which has a colour", () => {
  const { elements, textures } = look("splash_potion")!;
  expect(textures).toEqual({ item0: "item/potion_overlay", item1: "item/splash_potion" });
  const [liquid, , , bottle] = elements;
  expect(liquid.faces.north).toMatchObject({ texture: "#item0", tintindex: 0 });
  expect(bottle.faces.north.texture).toBe("#item1");
  expect(bottle.faces.north.tintindex).toBeUndefined();
  expect(bottle.from[2]).toBeLessThan(liquid.from[2]);

  const tint = (item: string, potion_contents?: string) =>
    frameTints.item_frame!({ item, ...(potion_contents && { potion_contents }) });
  expect(tint("splash_potion", "fire_resistance")).toEqual([1, 0.6, 0]);
  expect(tint("splash_potion")).not.toEqual([1, 0.6, 0]);
  expect(tint("diamond")).toEqual([1, 1, 1]);
  expect(tint("none")).toEqual([1, 1, 1]);
});

test("finds blocks that have another model as an item, and says so when there is nothing", () => {
  expect(look("oak_fence")!.elements.length).toBeGreaterThan(1);
  expect(look("oak_trapdoor")).toBeDefined();
  expect(look("no_such_thing")).toBeUndefined();
  const ghast = look("dried_ghast")!;
  expect(ghast.textures.item_top).toBe("minecraft:block/dried_ghast_hydration_0_top");
  expect(look("waxed_copper_block")).toEqual(look("copper_block"));
});
