import { describe, expect, it } from "vite-plus/test";
import { blockstateSchema } from "../minecraft/resources";
import {
  applyCellProperty,
  getBlockPropertyGroups,
  heldItem,
  readCellProperties,
  splitRider,
  withHeldItem,
} from "./cell-props";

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
    expect(tok).toBe("C:e-*");
    // Setting back to default removes the bracketed override
    tok = applyCellProperty("comparator", tok, schema, "powered", "false");
    expect(tok).toBe("C:e-");
    tok = applyCellProperty("comparator", tok, schema, "mode", "compare");
    expect(tok).toBe("C:e");
  });

  it("writes a repeater's delay, lock and power as shorthand", () => {
    const schema = blockstateSchema("repeater");
    let tok = "Rp:w[powered=true]";
    tok = applyCellProperty("repeater", tok, schema, "powered", "true");
    expect(tok).toBe("Rp:w*");
    tok = applyCellProperty("repeater", tok, schema, "delay", "2");
    tok = applyCellProperty("repeater", tok, schema, "locked", "true");
    expect(tok).toBe("Rp:w2=*");
    expect(readCellProperties("repeater", tok, schema)).toMatchObject({
      facing: "west",
      delay: "2",
      locked: "true",
      powered: "true",
    });
    tok = applyCellProperty("repeater", tok, schema, "delay", "1");
    tok = applyCellProperty("repeater", tok, schema, "powered", "false");
    expect(tok).toBe("Rp:w=");
  });

  it("writes a hopper that redstone disables in short", () => {
    const schema = blockstateSchema("hopper");
    expect(applyCellProperty("hopper", "H:e", schema, "enabled", "false")).toBe("H:e-");
    expect(applyCellProperty("hopper", "H:e-", schema, "facing", "down")).toBe("H:d-");
    expect(applyCellProperty("hopper", "H:d-", schema, "enabled", "true")).toBe("H:d");
    expect(applyCellProperty("hopper", "H:d[enabled=false]", schema, "enabled", "true")).toBe(
      "H:d",
    );
    expect(readCellProperties("hopper", "H:e-", schema)).toMatchObject({
      facing: "east",
      enabled: "false",
    });
    // The direction can be a formula, which has to stay as it is.
    const formula = "H[facing={output}]";
    const disabled = applyCellProperty("hopper", formula, schema, "enabled", "false");
    expect(disabled).toBe("H:-[facing={output}]");
    expect(applyCellProperty("hopper", disabled, schema, "enabled", "true")).toBe(formula);
  });

  it("tells a block from what shares its cell", () => {
    expect(splitRider("Cm:w")).toEqual(["Cm:w"]);
    expect(splitRider("Cm:w-+If:e=potion[potion_contents=healing]")).toEqual([
      "Cm:w-",
      "If:e=potion[potion_contents=healing]",
    ]);
    // A formula can have a plus as well.
    expect(splitRider("Rp:e{n + 1}+If:u={a + b}")).toEqual(["Rp:e{n + 1}", "If:u={a + b}"]);
    const schema = blockstateSchema("comparator");
    expect(applyCellProperty("comparator", "Cm:w+If:e", schema, "facing", "north")).toBe(
      "Cm:n+If:e",
    );
  });

  it("changes what is in an item frame", () => {
    expect(heldItem("If:e")).toBe("");
    expect(heldItem("If:e=potion[potion_contents=healing]")).toBe(
      "potion[potion_contents=healing]",
    );
    expect(withHeldItem("If", "diamond")).toBe("If:=diamond");
    expect(withHeldItem("If:e", "{item}")).toBe("If:e={item}");
    expect(withHeldItem("If:e=potion[potion_contents=healing]", "diamond")).toBe("If:e=diamond");
    expect(withHeldItem("If:e=diamond", "")).toBe("If:e");
    const schema = blockstateSchema("item_frame");
    const turned = (token: string) =>
      applyCellProperty("item_frame", token, schema, "facing", "up");
    expect(turned("If:e=potion[potion_contents=healing]")).toBe(
      "If:u=potion[potion_contents=healing]",
    );
    expect(turned("If:e={item}")).toBe("If:u={item}");
  });

  it("writes stairs that are upside down in short", () => {
    const schema = blockstateSchema("oak_stairs");
    expect(applyCellProperty("oak_stairs", "St", schema, "half", "top")).toBe("St:nu");
    expect(applyCellProperty("oak_stairs", "St:nu", schema, "facing", "east")).toBe("St:eu");
    expect(applyCellProperty("oak_stairs", "St:eu", schema, "half", "bottom")).toBe("St:e");
    expect(readCellProperties("oak_stairs", "St:eu", schema)).toMatchObject({
      facing: "east",
      half: "top",
    });
  });

  it("handles trapdoor shorthand (facing, half, open) and water", () => {
    const schema = blockstateSchema("oak_trapdoor");
    let tok = "Ot";
    tok = applyCellProperty("oak_trapdoor", tok, schema, "facing", "east");
    expect(tok).toBe("Ot:e");
    tok = applyCellProperty("oak_trapdoor", tok, schema, "half", "top");
    expect(tok).toBe("Ot:eu");
    tok = applyCellProperty("oak_trapdoor", tok, schema, "open", "true");
    expect(tok).toBe("Ot:eu*");
    tok = applyCellProperty("oak_trapdoor", tok, schema, "waterlogged", "true");
    expect(tok).toBe("Ot:eu*~");

    const read = readCellProperties("oak_trapdoor", tok, schema);
    expect(read.facing).toBe("east");
    expect(read.half).toBe("top");
    expect(read.open).toBe("true");
    expect(read.waterlogged).toBe("true");
  });

  it("mixes shorthand and [k=v] (e.g. waxed_copper_bulb)", () => {
    const schema = blockstateSchema("waxed_copper_bulb");
    let tok = "Cb";
    tok = applyCellProperty("waxed_copper_bulb", tok, schema, "lit", "true");
    expect(tok).toBe("Cb:*");
    tok = applyCellProperty("waxed_copper_bulb", tok, schema, "powered", "true");
    expect(tok).toBe("Cb:*[powered=true]");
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
    const potion = "=potion[potion_contents=healing]";
    expect(applyCellProperty("item_frame", `If:n${potion}`, frameSchema, "facing", "west")).toBe(
      `If:w${potion}`,
    );
    expect(applyCellProperty("item_frame", "If:n=diamond", frameSchema, "facing", "west")).toBe(
      "If:w=diamond",
    );

    const cartSchema = blockstateSchema("hopper_minecart");
    expect(applyCellProperty("hopper_minecart", "Mc", cartSchema, "facing", "north")).toBe("Mc:n");
  });

  it("writes the level of water after the symbol", () => {
    const schema = blockstateSchema("water");
    expect(applyCellProperty("water", "Wa", schema, "level", "3")).toBe("Wa:3");
    expect(applyCellProperty("water", "Wa[level=5]", schema, "level", "4")).toBe("Wa:4");
    expect(applyCellProperty("water", "Wa:3", schema, "level", "0")).toBe("Wa");
    expect(readCellProperties("water", "Wa:3", schema).level).toBe("3");
  });

  it("writes water, dripstone, bubbles and lamps in short", () => {
    const set = (id: string, token: string, name: string, value: string) =>
      applyCellProperty(id, token, blockstateSchema(id), name, value);
    expect(set("oak_slab", "Sl", "waterlogged", "true")).toBe("Sl:~");
    expect(set("oak_slab", "Sl:~", "type", "top")).toBe("Sl:u~");
    expect(set("oak_slab", "Sl:u[waterlogged=true]", "waterlogged", "false")).toBe("Sl:u");
    expect(set("pointed_dripstone", "Pd", "vertical_direction", "down")).toBe("Pd:d");
    expect(set("pointed_dripstone", "Pd:d", "vertical_direction", "up")).toBe("Pd");
    expect(set("bubble_column", "Bc", "drag", "false")).toBe("Bc:u");
    expect(set("redstone_lamp", "L", "lit", "true")).toBe("L:*");
    const read = readCellProperties("oak_slab", "Sl:u~", blockstateSchema("oak_slab"));
    expect(read).toMatchObject({ type: "top", waterlogged: "true" });
  });

  it("writes how a crafter is turned in one or two letters", () => {
    const schema = blockstateSchema("crafter");
    const turn = (token: string, to: string) =>
      applyCellProperty("crafter", token, schema, "orientation", to);
    expect(turn("Cr", "up_east")).toBe("Cr:ue");
    expect(turn("Cr:ue*", "west_up")).toBe("Cr:w*");
    expect(turn("Cr[orientation=up_east]", "up_north")).toBe("Cr:u");
    expect(applyCellProperty("crafter", "Cr:ds", schema, "triggered", "true")).toBe("Cr:ds*");
    expect(readCellProperties("crafter", "Cr:ds*", schema)).toMatchObject({
      orientation: "down_south",
      triggered: "true",
    });
    const { primary } = getBlockPropertyGroups("crafter", schema);
    expect(primary.map(({ name }) => name)).not.toContain("facing");
    expect(primary[0]!.values.map(({ label }) => label)).toHaveLength(12);
  });
});
