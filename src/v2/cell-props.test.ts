import { describe, expect, it } from "vite-plus/test";
import { blockstateSchema } from "../resources";
import { applyCellProperty, getBlockPropertyGroups, readCellProperties } from "./cell-props";

describe("cell-props", () => {
  it("loads complete Minecraft blockstate properties including logic-only and multipart defaults", () => {
    const wire = blockstateSchema("redstone_wire");
    expect(wire.properties.get("power")).toContain("15");
    expect(wire.defaults.power).toBe("0");

    const dropper = blockstateSchema("dropper");
    expect(dropper.properties.get("triggered")).toEqual(["true", "false"]);

    const chest = blockstateSchema("chest");
    expect(chest.properties.get("facing")).toContain("east");
    expect(chest.properties.get("type")).toContain("left");

    const wall = blockstateSchema("polished_blackstone_wall");
    expect(wall.properties.get("north")).toEqual(["none", "low", "tall"]);
    expect(wall.properties.get("up")).toEqual(["true", "false"]);
  });

  it("applies comparator shorthand and falls back cleanly to [k=v] for non-shorthand props", () => {
    const schema = blockstateSchema("comparator");
    let tok = "C";
    tok = applyCellProperty("comparator", tok, schema, "facing", "east");
    expect(tok).toBe("C:e");
    tok = applyCellProperty("comparator", tok, schema, "mode", "subtract");
    expect(tok).toBe("C:e-");
    tok = applyCellProperty("comparator", tok, schema, "powered", "true");
    expect(tok).toBe("C:e-[powered=true]");
    // Setting back to default removes the bracketed override
    tok = applyCellProperty("comparator", tok, schema, "powered", "false");
    expect(tok).toBe("C:e-");
    tok = applyCellProperty("comparator", tok, schema, "mode", "compare");
    expect(tok).toBe("C:e");
  });

  it("handles trapdoor shorthand (facing, half, open) plus raw waterlogged", () => {
    const schema = blockstateSchema("oak_trapdoor");
    let tok = "Ot";
    tok = applyCellProperty("oak_trapdoor", tok, schema, "facing", "east");
    expect(tok).toBe("Ot:e");
    tok = applyCellProperty("oak_trapdoor", tok, schema, "half", "top");
    expect(tok).toBe("Ot:eu");
    tok = applyCellProperty("oak_trapdoor", tok, schema, "open", "true");
    expect(tok).toBe("Ot:eu*");
    tok = applyCellProperty("oak_trapdoor", tok, schema, "waterlogged", "true");
    expect(tok).toBe("Ot:eu*[waterlogged=true]");

    const read = readCellProperties("oak_trapdoor", tok, schema);
    expect(read.facing).toBe("east");
    expect(read.half).toBe("top");
    expect(read.open).toBe("true");
    expect(read.waterlogged).toBe("true");
  });

  it("handles blocks without shorthand via [k=v] (e.g. waxed_copper_bulb)", () => {
    const schema = blockstateSchema("waxed_copper_bulb");
    let tok = "Cb";
    tok = applyCellProperty("waxed_copper_bulb", tok, schema, "lit", "true");
    expect(tok).toBe("Cb[lit=true]");
    tok = applyCellProperty("waxed_copper_bulb", tok, schema, "powered", "true");
    expect(tok).toBe("Cb[lit=true,powered=true]");
    tok = applyCellProperty("waxed_copper_bulb", tok, schema, "lit", "false");
    expect(tok).toBe("Cb[powered=true]");
  });

  it("does not collapse everyday redstone blocks prematurely, but groups large blocks", () => {
    expect(getBlockPropertyGroups("comparator", blockstateSchema("comparator")).more).toEqual([]);
    expect(getBlockPropertyGroups("repeater", blockstateSchema("repeater")).more).toEqual([]);
    expect(getBlockPropertyGroups("oak_trapdoor", blockstateSchema("oak_trapdoor")).more).toEqual(
      [],
    );

    const shelf = getBlockPropertyGroups(
      "chiseled_bookshelf",
      blockstateSchema("chiseled_bookshelf"),
    );
    expect(shelf.primary.map((p) => p.name)).toEqual(["facing"]);
    expect(shelf.more.length).toBe(6);
  });

  it("supports item_frame (preserving =item) and minecart facing shorthand", () => {
    const frameSchema = blockstateSchema("item_frame");
    expect(getBlockPropertyGroups("item_frame", frameSchema).primary.map((p) => p.name)).toEqual([
      "facing",
    ]);
    expect(applyCellProperty("item_frame", "If", frameSchema, "facing", "east")).toBe("If:e");
    expect(applyCellProperty("item_frame", "If:n=diamond", frameSchema, "facing", "west")).toBe(
      "If:w=diamond",
    );

    const cartSchema = blockstateSchema("hopper_minecart");
    expect(applyCellProperty("hopper_minecart", "Mc", cartSchema, "facing", "north")).toBe("Mc:n");
  });
});
