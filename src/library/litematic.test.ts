import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vite-plus/test";
import blocks from "../../mcmeta/summary/blocks/data.min.json";
import { composeDocument } from "../language/compose";
import { parseDocument } from "../language/parser";
import { isItem } from "../minecraft/items";
import { blockstateProperties, isBlock } from "../minecraft/resources";
import { entries, resolveLibraryDocument } from "./catalog";
import { createLitematic, litematicData, packBits } from "./litematic";

const compose = (source: string) =>
  composeDocument(parseDocument(source, { isBlock }), {
    resolveSchematic: (path) => resolveLibraryDocument(path, isBlock),
    isBlock,
    isItem,
    statesOf: blockstateProperties,
  });

/** Reads a file like Minecraft does, without anything from the code that writes it. */
function readNbt(file: Uint8Array) {
  const data = gunzipSync(file);
  let at = 0;
  const skip = (size: number) => (at += size) - size;
  const int = () => data.readInt32BE(skip(4));
  const text = () => {
    const size = data.readUInt16BE(skip(2));
    const end = at + size;
    let found = "";
    while (at < end) {
      const first = data[skip(1)]!;
      const more = first < 0x80 ? 0 : first < 0xe0 ? 1 : 2;
      let code = first & [0x7f, 0x1f, 0x0f][more]!;
      for (let i = 0; i < more; i++) code = (code << 6) | (data[skip(1)]! & 0x3f);
      found += String.fromCharCode(code);
    }
    return found;
  };
  const times = (read: () => unknown) => Array.from({ length: int() }, read);
  const read = (type: number): any => {
    if (type === 1) return data.readInt8(skip(1));
    if (type === 3) return int();
    if (type === 4) return data.readBigInt64BE(skip(8));
    if (type === 5) return data.readFloatBE(skip(4));
    if (type === 6) return data.readDoubleBE(skip(8));
    if (type === 8) return text();
    if (type === 9) {
      const inside = data[skip(1)]!;
      return times(() => read(inside));
    }
    if (type === 11) return times(int);
    if (type === 12) return times(() => data.readBigInt64BE(skip(8)));
    if (type !== 10) throw new Error(`There is no type ${type}.`);
    const found: Record<string, any> = {};
    for (let next = data[skip(1)]!; next; next = data[skip(1)]!) {
      const name = text();
      found[name] = read(next);
    }
    return found;
  };
  expect(data[skip(1)]).toBe(10);
  expect(text()).toBe("");
  const root = read(10);
  expect(at).toBe(data.length);
  return root;
}

async function exported(source: string, title = "Test") {
  const scene = compose(source);
  expect(scene.errors).toEqual([]);
  const file = readNbt(await createLitematic(scene, { title }));
  const region = file.Regions[title];
  const { x: width, y: height, z: depth } = region.Size;
  const bits = BigInt(Math.max(2, Math.ceil(Math.log2(region.BlockStatePalette.length))));
  // All the longs as one large number, of which the first is the lowest part.
  const all = BigInt(
    `0x${region.BlockStates.map((long: bigint) =>
      BigInt.asUintN(64, long).toString(16).padStart(16, "0"),
    )
      .reverse()
      .join("")}`,
  );
  const blockAt = (x: number, y: number, z: number) => {
    const place = BigInt((y * depth + z) * width + x);
    const index = Number((all >> (place * bits)) & ((1n << bits) - 1n));
    const { Name, Properties } = region.BlockStatePalette[index];
    return { id: Name.replace("minecraft:", ""), ...Properties };
  };
  return { file, region, blockAt, size: [width, height, depth] };
}

const build = (row: string, legend: string, notes = "") =>
  `legend:\n${legend}\nbuild:\n  slice { plane: xz }:\n    | ${row} |\n${notes}`;

describe("litematic", () => {
  it("packs numbers across the edge of a long", () => {
    const values = Array.from({ length: 40 }, (_, i) => (i * 7) % 32);
    const longs = packBits(values, 5);
    expect(longs.length).toBe(4);
    let all = 0n;
    longs.forEach((long, i) => (all |= BigInt.asUintN(64, long) << BigInt(i * 64)));
    expect(values.map((_, i) => Number((all >> BigInt(i * 5)) & 31n))).toEqual(values);
  });

  it("puts each block in its place, with all of its states", async () => {
    const { file, blockAt, size } = await exported(
      build("S | R:e2 | . | L", "  S = stone\n  R = repeater\n  L = oak_leaves"),
      "Ünï 🐸",
    );
    expect(size).toEqual([4, 1, 1]);
    expect(blockAt(0, 0, 0)).toEqual({ id: "stone" });
    expect(blockAt(1, 0, 0)).toEqual({
      id: "repeater",
      delay: "2",
      facing: "west",
      locked: "false",
      powered: "false",
    });
    expect(blockAt(2, 0, 0)).toEqual({ id: "air" });
    // Or it would disappear.
    expect(blockAt(3, 0, 0).persistent).toBe("true");
    expect(file.Version).toBe(7);
    expect(file.Metadata.TotalBlocks).toBe(3);
    expect(file.Metadata.TotalVolume).toBe(4);
  });

  it("fills chests, crafters and minecarts", async () => {
    const { region, blockAt } = await exported(
      build(
        "C:se 1 | C:sw 1 | A:e 2 | K:e+M 3",
        "  C = chest\n  A = crafter\n  K = powered_rail\n  M = hopper_minecart",
        'notes:\n  1 = { inventory: [] >> add("stick", 27) >> add("stone:5", 1) >> pad(54) } Full\n' +
          '  2 = { inventory: ["splash_potion[potion_contents=infested]"] >> add(null, 8) }\n' +
          '  3 = { inventory: ["", "diamond:3"] }\n',
      ),
    );
    expect(blockAt(0, 0, 0).type).toBe("right");
    expect(blockAt(1, 0, 0).type).toBe("left");
    const [right, left, crafter] = region.TileEntities;
    expect(right.id).toBe("minecraft:chest");
    expect(right.Items.length).toBe(27);
    expect(left.Items).toEqual([{ Slot: 0, id: "minecraft:stone", count: 5 }]);
    expect(crafter).toMatchObject({ x: 2, y: 0, z: 0, disabled_slots: [1, 2, 3, 4, 5, 6, 7, 8] });
    expect(crafter.Items[0].components).toEqual({
      "minecraft:potion_contents": { potion: "minecraft:infested" },
    });
    expect(blockAt(3, 0, 0)).toMatchObject({ id: "powered_rail", shape: "east_west" });
    expect(region.Entities).toEqual([
      {
        id: "minecraft:hopper_minecart",
        Pos: [3.5, 0.0625, 0.5],
        Rotation: [0, 0],
        Items: [{ Slot: 1, id: "minecraft:diamond", count: 3 }],
      },
    ]);
  });

  it("hangs item frames, and puts mobs and boats down", async () => {
    const { region, blockAt } = await exported(
      build(
        "F:n=clock | S:e | B:w 1",
        "  F = item_frame\n  S = red_sheep\n  B = oak_boat",
        'notes:\n  1 = { passengers: ["zombie"] }\n',
      ),
    );
    expect([0, 1, 2].map((x) => blockAt(x, 0, 0).id)).toEqual(["air", "air", "air"]);
    const [frame, sheep, boat] = region.Entities;
    expect(frame).toMatchObject({
      id: "minecraft:item_frame",
      Facing: 2,
      Pos: [0.5, 0.5, 0.96875],
      Item: { id: "minecraft:clock", count: 1 },
    });
    expect(sheep).toMatchObject({ id: "minecraft:sheep", Color: 14, Rotation: [270, 0] });
    expect(boat).toMatchObject({ id: "minecraft:oak_boat", Rotation: [90, 0] });
    expect(boat.Passengers.map(({ id }: { id: string }) => id)).toEqual(["minecraft:zombie"]);
  });

  // What is made up here, such as half a double chest, would be missing in the game.
  it.each(entries.map(({ path, text }) => [path, text]))(
    'writes only what the game has for "%s"',
    async (_, text) => {
      const scene = compose(text);
      const { Regions } = litematicData(scene, { title: "Test" });
      const { BlockStatePalette, TileEntities } = Regions.Test!;
      for (const { Name, Properties = {} } of BlockStatePalette as any[]) {
        const [known] = (blocks as Record<string, any>)[Name.replace("minecraft:", "")] ?? [];
        expect(known, Name).toBeDefined();
        expect(Object.keys(Properties).sort(), Name).toEqual(Object.keys(known).sort());
        for (const [name, value] of Object.entries(Properties))
          expect(known[name], `${Name} ${name}`).toContain(value);
      }
      for (const { x, y, z } of TileEntities as any[])
        expect(scene.cells.find(({ pos }) => pos.join() === [x, y, z].join())).toBeDefined();
      expect(readNbt(await createLitematic(scene, { title: "Test" })).Version).toBe(7);
    },
  );
});
