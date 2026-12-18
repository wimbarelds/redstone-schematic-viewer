// Turns the 2D grid into 3D blocks with Minecraft block states.
import { doubleChestId } from "./chests";
import { CARTS, RAILS } from "./carts";
import type { Frame } from "./frames";
import type { Cell, Dir, Schematic } from "./parser";

export type Vec = [number, number, number];

export interface PlacedBlock {
  pos: Vec;
  id: string;
  properties: Record<string, string>;
  cell: Cell;
}

const NAMES: Record<Dir, string> = {
  n: "north",
  e: "east",
  s: "south",
  w: "west",
  u: "up",
  d: "down",
};
const OPPOSITE: Record<Dir, Dir> = { n: "s", s: "n", e: "w", w: "e", u: "d", d: "u" };
const STEP: Record<"n" | "e" | "s" | "w", Vec> = {
  n: [0, 0, -1],
  e: [1, 0, 0],
  s: [0, 0, 1],
  w: [-1, 0, 0],
};
const NOT_SOLID = new Set([
  "hopper",
  "comparator",
  "repeater",
  "redstone_wire",
  "redstone_torch",
  "lever",
  "stone_button",
  "chest",
  "glass",
  "scaffolding",
  "item_frame",
  "glow_item_frame",
  "water",
  "oak_leaves",
  "cauldron",
  "lava_cauldron",
  ...RAILS,
  ...CARTS,
]);

export function layout(model: Schematic): { size: Vec; blocks: PlacedBlock[] } {
  const height = Math.max(1, model.rows.length);
  const width = Math.max(1, ...model.rows.map((row) => row.length));
  // A ground block adds a layer under a top view, which lifts the schematic by one.
  const ground = model.view === "top" ? model.ground : "";
  const size: Vec = model.view === "side" ? [width, height, 1] : [width, ground ? 2 : 1, height];

  const cells = new Map<string, Cell>();
  const placed: Array<{ pos: Vec; cell: Cell }> = [];
  model.rows.forEach((row, r) =>
    row.forEach((cell, c) => {
      if (!cell) return;
      const pos: Vec = model.view === "side" ? [c, height - 1 - r, 0] : [c, 0, r];
      cells.set(pos.join(), cell);
      placed.push({ pos, cell });
    }),
  );

  const at = ([x, y, z]: Vec, [dx, dy, dz]: Vec) => cells.get([x + dx, y + dy, z + dz].join());
  const blocks = placed.flatMap(({ pos, cell }) => {
    const [id, properties] = withCart(cell, blockState(cell, pos, at, model));
    const placed = [{ pos, id, properties, cell }];
    // A frame beside a block fills the same cell as it.
    if (cell.frame)
      placed.push({ pos, id: cell.frame.id, properties: frameState(cell.frame), cell });
    return placed;
  });
  if (ground) {
    for (const block of blocks) block.pos = [block.pos[0], 1, block.pos[2]];
    const cell: Cell = { id: ground, dir: "", setting: "", notes: [], token: "ground" };
    for (let x = 0; x < width; x++)
      for (let z = 0; z < height; z++)
        blocks.push({ pos: [x, 0, z], id: ground, properties: {}, cell });
  }
  return { size, blocks };
}

const frameState = (frame: Frame) => ({
  facing: NAMES[frame.dir as Dir],
  item: frame.item || "none",
});

/** A cart and its rail are one made-up block: see carts.ts. */
function withCart(
  cell: Cell,
  [id, properties]: [string, Record<string, string>],
): [string, Record<string, string>] {
  const cart = cell.cart?.id ?? (CARTS.has(id) ? id : undefined);
  if (!cart) return [id, properties];
  const rail = RAILS.has(id) ? id : "none";
  const dir = cell.cart?.dir || cell.dir;
  return [cart, { ...properties, rail, axis: dir === "n" || dir === "s" ? "z" : "x" }];
}

/** The shape of a rail, from the cell's direction and setting. */
function railShape({ dir, setting }: Cell) {
  if (setting.includes("^")) return `ascending_${NAMES[dir || "e"]}`;
  if ((dir === "n" || dir === "s") && (setting === "e" || setting === "w"))
    return `${NAMES[dir]}_${NAMES[setting]}`;
  return dir === "n" || dir === "s" ? "north_south" : "east_west";
}

type Lookup = (pos: Vec, offset: Vec) => Cell | undefined;

function blockState(
  cell: Cell,
  pos: Vec,
  at: Lookup,
  model: Schematic,
): [string, Record<string, string>] {
  const { id, setting } = cell;
  const dir = cell.dir || "s";
  const facing = NAMES[dir];
  const back = NAMES[OPPOSITE[dir]];
  // A trapdoor lies in the bottom half of its cell, or with u in the top half.
  if (id.endsWith("_trapdoor")) {
    const turned = cell.dir && !"ud".includes(cell.dir) ? facing : "east";
    const half = cell.dir === "u" ? "top" : "bottom";
    return [id, { facing: turned, half, open: "false", waterlogged: "false" }];
  }
  if (cell.id === "item_frame" || cell.id === "glow_item_frame")
    return [id, frameState({ id, dir: cell.dir || "s", item: setting.slice(1) })];
  switch (id) {
    case "hopper":
      return [id, { facing, enabled: "true" }];
    // In game, "facing" of a repeater or comparator is its input side.
    case "repeater":
      return [id, { facing: back, delay: setting || "1", locked: "false", powered: "false" }];
    case "comparator":
      return [
        id,
        { facing: back, mode: setting === "-" ? "subtract" : "compare", powered: "false" },
      ];
    // In game, "facing" of an observer is the side it watches.
    case "observer":
      return [id, { facing: back, powered: "false" }];
    case "redstone_torch":
      return dir === "u" ? [id, { lit: "true" }] : ["redstone_wall_torch", { facing, lit: "true" }];
    case "lever":
    case "stone_button": {
      const face = dir === "u" ? "floor" : dir === "d" ? "ceiling" : "wall";
      return [
        id,
        { face, facing: face === "wall" ? facing : "east", powered: String(setting === "*") },
      ];
    }
    case "piston":
    case "sticky_piston":
      return [id, { facing, extended: "false" }];
    case "dropper":
    case "dispenser":
      return [id, { facing, triggered: "false" }];
    case "chest": {
      const half = chestHalf(cell, pos, at, model.view === "top");
      return half
        ? [doubleChestId(half), { facing }]
        : [id, { facing, type: "single", waterlogged: "false" }];
    }
    case "quartz_slab":
      return [id, { type: dir === "u" ? "top" : "bottom", waterlogged: "false" }];
    case "barrel":
      return [id, { facing: cell.dir ? facing : "up", open: "false" }];
    case "redstone_wire":
      return [
        id,
        {
          ...dustSides(pos, at, model.view === "top"),
          power: setting ? setting.slice(1) || "15" : "0",
        },
      ];
    case "furnace":
      return [id, { facing: cell.dir ? facing : "south", lit: "false" }];
    case "scaffolding": {
      // Scaffolding without a solid block under it shows its hanging frame.
      const below = at(pos, [0, -1, 0]);
      const bottom = String(below?.id !== "scaffolding" && !isSolid(below));
      return [id, { bottom, distance: "0", waterlogged: "false" }];
    }
    case "rail":
      return [id, { shape: railShape(cell), waterlogged: "false" }];
    case "powered_rail":
    case "detector_rail":
    case "activator_rail": {
      const powered = String(setting.includes("*"));
      return [id, { shape: railShape(cell), powered, waterlogged: "false" }];
    }
    // A crafter's direction is the side it crafts towards.
    case "crafter": {
      const orientation = dir === "u" ? "up_north" : dir === "d" ? "down_north" : `${facing}_up`;
      return [id, { orientation, crafting: "false", triggered: "false" }];
    }
    case "amethyst_cluster":
      return [id, { facing: NAMES[dir || "u"], waterlogged: "false" }];
    case "redstone_lamp":
      return [id, { lit: "false" }];
    default:
      return [id, {}];
  }
}

/** Which half of a double chest this is, if its other half is beside it and joins back. */
function chestHalf(cell: Cell, pos: Vec, at: Lookup, top: boolean): "left" | "right" | undefined {
  const join = cell.setting as keyof typeof STEP;
  if (!join) return;
  const [dx, dz] = [STEP[join][0], STEP[join][2]];
  // A side view lies along east-west, so a partner to the north or south is not drawn.
  if (!top && dz) return;
  const other = at(pos, [dx, 0, dz]);
  const facing = cell.dir || "s";
  if (other?.id !== "chest" || (other.dir || "s") !== facing) return;
  if (other.setting !== OPPOSITE[join]) return;
  const clockwise = { n: "e", e: "s", s: "w", w: "n" }[facing as keyof typeof STEP];
  return join === clockwise ? "left" : "right";
}

const isDust = (cell?: Cell) => cell?.id === "redstone_wire";
const isSolid = (cell?: Cell) => !!cell && !NOT_SOLID.has(cell.id);

/** Does dust lying on the `from` side of this neighbour point into it? */
function connects(cell: Cell | undefined, from: Dir) {
  if (!cell) return false;
  if (
    [
      "redstone_wire",
      "redstone_torch",
      "redstone_block",
      "lever",
      "stone_button",
      "comparator",
    ].includes(cell.id)
  )
    return true;
  if (cell.id === "detector_rail") return true;
  if (cell.id === "repeater") return cell.dir === from || cell.dir === OPPOSITE[from];
  return cell.id === "observer" && cell.dir === from;
}

function dustSides(pos: Vec, at: Lookup, flat: boolean) {
  const sides: Record<string, string> = {
    north: "none",
    east: "none",
    south: "none",
    west: "none",
  };
  const connected: Dir[] = [];
  for (const d of ["n", "e", "s", "w"] as const) {
    const [dx, , dz] = STEP[d];
    const beside = at(pos, [dx, 0, dz]);
    const climbs =
      isDust(at(pos, [dx, 1, dz])) &&
      (isSolid(beside) || beside?.id === "glass") &&
      !isSolid(at(pos, [0, 1, 0]));
    const drops = isDust(at(pos, [dx, -1, dz])) && !isSolid(beside);
    if (climbs) sides[NAMES[d]] = "up";
    else if (connects(beside, OPPOSITE[d]) || drops) sides[NAMES[d]] = "side";
    else continue;
    connected.push(d);
  }
  // Dust with a single connection forms a straight line; with none we draw an east-west line.
  if (connected.length === 0) {
    // Lone dust on a floor is a cross, powering every side. In a side view only east and west show.
    sides.east = sides.west = "side";
    if (flat) sides.north = sides.south = "side";
  }
  if (connected.length === 1 && sides[NAMES[OPPOSITE[connected[0]]]] === "none")
    sides[NAMES[OPPOSITE[connected[0]]]] = "side";
  return sides;
}
