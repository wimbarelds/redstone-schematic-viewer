// Turns a schematic into a file for Litematica, the Minecraft mod that shows a build as something to copy.
import type { ComposedScene } from "../language/compose";
import type { Cell } from "../language/cell";
import { resolveBlocks, type PlacedBlock, type Vec } from "../minecraft/blocks";
import { allStates, gameBlock, type GameBlock } from "../minecraft/game-blocks";
import type { Inventory, Stack } from "../minecraft/items";
import { CARTS } from "../minecraft/models/carts";
import { frameOf, type Frame } from "../minecraft/models/frames";
import { mobOffset, MOBS } from "../minecraft/models/mobs";
import { byte, double, float, gzip, writeNbt, type Compound } from "./nbt";

/** The game version that the file says it is for, which is 26.3. A newer game brings it up to date by itself. */
const DATA_VERSION = 5023;
/** The version of the format, since Minecraft 1.20.5. */
const VERSION = 7;
const SUB_VERSION = 1;

/** The slots of what holds items, by the name that the game has for its contents. */
const SLOTS: Record<string, number> = {
  chest: 27,
  trapped_chest: 27,
  barrel: 27,
  shulker_box: 27,
  hopper: 5,
  dropper: 9,
  dispenser: 9,
  crafter: 9,
  furnace: 3,
  blast_furnace: 3,
  smoker: 3,
  brewing_stand: 5,
};
const CART_SLOTS: Record<string, number> = { chest_minecart: 27, hopper_minecart: 5 };

const SHEEP_COLOURS = [
  "white",
  "orange",
  "magenta",
  "light_blue",
  "yellow",
  "lime",
  "pink",
  "gray",
  "light_gray",
  "cyan",
  "purple",
  "blue",
  "brown",
  "green",
  "red",
  "black",
];
/** How far something that looks this way is turned, in degrees. */
const YAW: Record<string, number> = { south: 0, west: 90, north: 180, east: 270 };
/** For each way that an item frame can face: its number, how it is turned, and the way itself. */
const FRAME_WAYS: Record<string, [facing: number, yaw: number, pitch: number, way: Vec]> = {
  d: [0, 0, 90, [0, -1, 0]],
  u: [1, 0, -90, [0, 1, 0]],
  n: [2, 180, 0, [0, 0, -1]],
  s: [3, 0, 0, [0, 0, 1]],
  w: [4, 90, 0, [-1, 0, 0]],
  e: [5, 270, 0, [1, 0, 0]],
};

const named = (id: string) => `minecraft:${id}`;

const writeStack = ({ id, count, potion }: Stack): Compound => ({
  id: named(id),
  count,
  components: potion ? { "minecraft:potion_contents": { potion: named(potion) } } : undefined,
});

const writeItems = (slots: Inventory) =>
  slots.flatMap((stack, slot) =>
    stack && stack !== "disabled" ? [{ Slot: byte(slot), ...writeStack(stack) }] : [],
  );

function writeEntity(
  id: string,
  [x, y, z]: Vec,
  yaw: number,
  pitch = 0,
  more?: Compound,
): Compound {
  return {
    id: named(id),
    Pos: [double(x), double(y), double(z)],
    Rotation: [float(yaw), float(pitch)],
    ...more,
  };
}

/** A mob or a boat. The ones here come in kinds that are one and the same mob in the game. */
function writeMob(id: string, pos: Vec, facing: string, riders: Compound[] = []): Compound {
  const [kind = "", mob = ""] = id.match(/^(\w+)_(sheep|frog|armadillo)$/)?.slice(1) ?? [];
  const own: Record<string, Compound> = {
    sheep: { Color: byte(SHEEP_COLOURS.indexOf(kind)) },
    frog: { variant: named(kind) },
    armadillo: { state: kind },
  };
  return writeEntity(mob || id, pos, YAW[facing] ?? 0, 0, {
    ...own[mob],
    // Without this, it may be gone once nobody is around.
    PersistenceRequired: id.endsWith("_boat") ? undefined : byte(1),
    Passengers: riders.length ? riders : undefined,
  });
}

function writeFrame({ id, dir, item, potion }: Frame, [x, y, z]: Vec): Compound {
  const [facing, yaw, pitch, way] = FRAME_WAYS[dir] ?? FRAME_WAYS.s!;
  // It hangs against the block behind it.
  const [dx, dy, dz] = way.map((step) => 0.5 - step * 0.46875) as Vec;
  return writeEntity(id, [x + dx, y + dy, z + dz], yaw, pitch, {
    Facing: byte(facing),
    block_pos: new Int32Array([x, y, z]),
    TileX: x,
    TileY: y,
    TileZ: z,
    Item: item ? writeStack({ id: item, count: 1, potion }) : undefined,
  });
}

/** What moves or hangs in a cell. In the game, those are not blocks. */
function writeEntities(block: PlacedBlock, shared: PlacedBlock[], items: Inventory): Compound[] {
  const { cell, id, properties } = block;
  const [x, y, z] = block.pos;
  const standing = (states: Record<string, string>): Vec => {
    const [dx, dy, dz] = mobOffset(states);
    return [x + 0.5 + dx, y + dy, z + 0.5 + dz];
  };
  const entities: Compound[] = [];
  const frame = frameOf(cell);
  if (frame) entities.push(writeFrame({ ...frame, dir: frame.dir || "s" }, block.pos));
  if (CARTS.has(id)) {
    const slots = CART_SLOTS[id] ?? 0;
    const height = properties.shape?.startsWith("ascending") ? 0.5625 : 0.0625;
    entities.push(
      writeEntity(id, [x + 0.5, y + height, z + 0.5], properties.axis === "z" ? 90 : 0, 0, {
        Items: slots ? writeItems(items.slice(0, slots)) : undefined,
      }),
    );
  }
  const mobs = shared.filter((other) => MOBS.has(other.id));
  // The passengers come after the boat that they are in.
  const main = MOBS.has(id) ? block : mobs.shift();
  if (main) {
    const riders = mobs.map((rider) =>
      writeMob(rider.id, standing(rider.properties), rider.properties.facing ?? "south"),
    );
    const at = standing(main.properties);
    entities.push(writeMob(main.id, at, main.properties.facing ?? "south", riders));
  }
  return entities;
}

/** The name that the game has for what a block holds, if it holds items. */
function holderOf(id: string): string | undefined {
  const holder = id.endsWith("shulker_box")
    ? "shulker_box"
    : id.endsWith("copper_chest")
      ? "chest"
      : id;
  return Object.hasOwn(SLOTS, holder) ? holder : undefined;
}

/** What is in a block, for the ones that hold items. */
function writeContents({ id, properties }: GameBlock, items: Inventory, pos: Vec) {
  const holder = holderOf(id);
  if (!holder || !items.length) return;
  const count = SLOTS[holder]!;
  // The contents of a whole double chest start in its right half.
  const from = items.length > count && properties.type === "left" ? count : 0;
  const slots = items.slice(from, from + count);
  const [x, y, z] = pos;
  const off = slots.flatMap((slot, i) => (slot === "disabled" ? [i] : []));
  return {
    id: named(holder),
    x,
    y,
    z,
    Items: writeItems(slots),
    disabled_slots: holder === "crafter" ? new Int32Array(off) : undefined,
  };
}

/** The states of a block that is placed by a player. */
function statesToPlace(block: GameBlock, cell: Cell) {
  const states = allStates(block);
  // Leaves that are not placed by a player disappear when there is no log near them.
  if ("persistent" in states && !cell.rawProps?.persistent) states.persistent = "true";
  return states;
}

/** Packs numbers of a few bits each into 64-bit ones, one straight after the other. */
export function packBits(values: ArrayLike<number>, bits: number): BigInt64Array<ArrayBuffer> {
  const halves = new Uint32Array(Math.ceil((values.length * bits) / 64) * 2);
  for (let i = 0; i < values.length; i++) {
    const start = i * bits;
    const half = Math.floor(start / 32);
    const shift = start % 32;
    halves[half]! |= values[i]! << shift;
    if (shift + bits > 32) halves[half + 1]! |= values[i]! >>> (32 - shift);
  }
  const longs = new BigInt64Array(halves.length / 2);
  for (let i = 0; i < longs.length; i++)
    longs[i] = (BigInt(halves[i * 2 + 1]!) << 32n) | BigInt(halves[i * 2]!);
  return longs;
}

export interface LitematicInfo {
  title: string;
  author?: string;
}

/** What goes in the file. The notes are not in it, apart from the items that they say are in a block. */
export function litematicData(scene: ComposedScene, { title, author = "" }: LitematicInfo) {
  const [width, height, depth] = scene.size;
  const palette = new Map<string, number>([["air", 0]]);
  const states: Compound[] = [{ Name: named("air") }];
  const places = new Uint32Array(width * height * depth);
  const contents: Compound[] = [];
  const entities: Compound[] = [];

  // The first of those in the same place is the block, and the rest is what it shares that place with.
  const byPlace = new Map<string, PlacedBlock[]>();
  for (const block of resolveBlocks(scene.cells, scene.size).blocks) {
    const place = block.pos.join();
    const there = byPlace.get(place);
    if (there) there.push(block);
    else if (!block.cell.sample) byPlace.set(place, [block]);
  }
  for (const [main, ...shared] of byPlace.values() as Iterable<[PlacedBlock, ...PlacedBlock[]]>) {
    const { pos, cell } = main;
    const items = cell.notes.map((note) => scene.notes.get(note)?.inventory).find(Boolean) ?? [];
    entities.push(...writeEntities(main, shared, items));
    const block = gameBlock(main);
    if (!block || block.id === "air") continue;

    const properties = statesToPlace(block, cell);
    const key = JSON.stringify([block.id, properties]);
    let index = palette.get(key);
    if (index === undefined) {
      palette.set(key, (index = states.length));
      const hasStates = Object.keys(properties).length > 0;
      states.push({ Name: named(block.id), Properties: hasStates ? properties : undefined });
    }
    const [x, y, z] = pos;
    places[(y * depth + z) * width + x] = index;
    const held = writeContents(block, items, pos);
    if (held) contents.push(held);
  }

  const size = { x: width, y: height, z: depth };
  const now = BigInt(Date.now());
  const bits = Math.max(2, 32 - Math.clz32(states.length - 1));
  return {
    MinecraftDataVersion: DATA_VERSION,
    Version: VERSION,
    SubVersion: SUB_VERSION,
    Metadata: {
      Name: title,
      Author: author,
      Description: "",
      RegionCount: 1,
      TotalBlocks: places.reduce((sum, index) => sum + (index ? 1 : 0), 0),
      TotalVolume: places.length,
      TimeCreated: now,
      TimeModified: now,
      EnclosingSize: size,
    },
    Regions: {
      [title]: {
        Position: { x: 0, y: 0, z: 0 },
        Size: size,
        BlockStatePalette: states,
        BlockStates: packBits(places, bits),
        TileEntities: contents,
        Entities: entities,
        PendingBlockTicks: [],
        PendingFluidTicks: [],
      },
    },
  } satisfies Compound;
}

/** The bytes of a `.litematic` file. */
export const createLitematic = (scene: ComposedScene, info: LitematicInfo) =>
  gzip(writeNbt(litematicData(scene, info)));
