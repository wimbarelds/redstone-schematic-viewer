import { describe, expect, it } from "vite-plus/test";
import { fallbackProperties } from "./resources";

describe("fallbackProperties", () => {
  it("draws what the notation leaves out as in a newly made block", () => {
    expect(fallbackProperties("oak_stairs")).toEqual({
      facing: "north",
      half: "bottom",
      shape: "straight",
    });
    expect(fallbackProperties("oak_log")).toEqual({ axis: "y" });
    expect(fallbackProperties("stone")).toEqual({});
  });

  it("covers blocks that are drawn in parts, such as the back of a shelf", () => {
    expect(fallbackProperties("oak_shelf")).toMatchObject({
      powered: "false",
      side_chain: "unconnected",
    });
    expect(fallbackProperties("glass_pane")).toMatchObject({ north: "false", east: "false" });
  });

  it("covers heads, which have models of our own", () => {
    expect(fallbackProperties("skeleton_wall_skull")).toMatchObject({ facing: "north" });
  });
});
