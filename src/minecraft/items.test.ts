import { describe, expect, it } from "vite-plus/test";
import { itemOfBlock } from "./items";

describe("itemOfBlock", () => {
  it("finds the item that places a block", () => {
    expect(itemOfBlock("piston")).toBe("piston");
    expect(itemOfBlock("cobblestone_wall")).toBe("cobblestone_wall");
    expect(itemOfBlock("redstone_wall_torch")).toBe("redstone_torch");
    expect(itemOfBlock("dragon_wall_head")).toBe("dragon_head");
    expect(itemOfBlock("redstone_wire")).toBe("redstone");
  });

  it("knows that some blocks have none", () => {
    for (const id of ["air", "water", "potted_cactus"]) expect(itemOfBlock(id)).toBeUndefined();
  });
});
