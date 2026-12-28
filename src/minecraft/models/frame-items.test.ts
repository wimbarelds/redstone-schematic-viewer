import { expect, test } from "vite-plus/test";
import models from "../../../mcmeta/summary/assets/model/data.min.json";
import { frameItem } from "./frame-items";

/** Every texture has two pixels next to each other, in its top left corner. */
const pixelsOf = (texture: string) =>
  texture.includes("no_such") ? undefined : (u: number, v: number) => v === 0 && u < 2;
const look = (item: string) => frameItem(item, models, pixelsOf);

test("shows items flat, and blocks as small blocks sunk into the frame", () => {
  expect(look("magma_cream")?.textures).toEqual({ item: "item/magma_cream" });
  expect(look("lever")?.textures).toEqual({ item: "block/lever" });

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

test("finds blocks that have another model as an item, and says so when there is nothing", () => {
  expect(look("oak_fence")!.elements.length).toBeGreaterThan(1);
  expect(look("oak_trapdoor")).toBeDefined();
  expect(look("no_such_thing")).toBeUndefined();
  const ghast = look("dried_ghast")!;
  expect(ghast.textures.item_top).toBe("minecraft:block/dried_ghast_hydration_0_top");
  expect(look("waxed_copper_block")).toEqual(look("copper_block"));
});
