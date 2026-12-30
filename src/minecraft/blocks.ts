// Turns 3D composed cells into Minecraft block states, ready to be drawn.
import { doubleChestId } from "./models/chests";
import { CARTS, RAILS } from "./models/carts";
import { BOATS } from "./models/boats";
import { liftOf, MOBS, seatsIn } from "./models/mobs";
import type { Frame } from "./models/frames";
import type { Cell, Dir } from "../language/cell";
import { crafterOrientation, isChest, LIQUIDS } from "../language/cell";
import { blockstateSchema } from "./resources";
import type { CellProvenance, PlacedCell } from "../language/compose";

export type Vec = [number, number, number];

export interface PlacedBlock {
  pos: Vec;
  id: string;
  properties: Record<string, string>;
  cell: Cell;
  /** True on the representative copy of a slice/repeat group (controls note badge placement). */
  primarySlice: boolean;
  /** Originating top-level composition instance ID (for 3D selection & sync). */
  instanceId?: string;
  /** Source AST provenance in the root document (for editor caret -> 3D highlighting). */
  provenance?: CellProvenance;
  /** The parts of the build it belongs to: see `ScenePart`. */
  part?: string;
  /** Which copy of each of those parts it is in. */
  copies?: readonly number[];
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
const STEP3D: Record<Dir, Vec> = {
  ...STEP,
  u: [0, 1, 0],
  d: [0, -1, 0],
};
const NOT_SOLID = new Set([
  "hopper",
  "comparator",
  "repeater",
  "redstone_wire",
  "redstone_torch",
  "lever",
  "stone_button",
  "glass",
  "scaffolding",
  "item_frame",
  "glow_item_frame",
  "water",
  "oak_leaves",
  "cauldron",
  "lava_cauldron",
  "piston_head",
  ...RAILS,
  ...CARTS,
  ...MOBS,
]);

export function resolveBlocks(
  placed: PlacedCell[],
  size: Vec,
): { size: Vec; blocks: PlacedBlock[] } {
  const cells = new Map<string, Cell>();
  for (const item of placed) {
    cells.set(item.pos.join(), item.cell);
  }
  const at = ([x, y, z]: Vec, [dx, dy, dz]: Vec) => cells.get([x + dx, y + dy, z + dz].join());
  const blocks = placed.flatMap(
    ({ pos, cell, primarySlice, instanceId, provenance, part, copies }) => {
      const [rawId, baseProps] = withCart(cell, blockState(cell, pos, at));
      const properties = cell.rawProps ? { ...baseProps, ...cell.rawProps } : baseProps;
      const entries: PlacedBlock[] = [
        { pos, id: rawId, properties, cell, primarySlice, instanceId, provenance, part, copies },
      ];
      // These fill the same cell as the block.
      const share = (id: string, properties: Record<string, string>) =>
        entries.push({ ...entries[0], id, properties, primarySlice: false });
      if (cell.frame) share(cell.frame.id, frameState(cell.frame));
      const lift = liftOf(cell, properties);
      if (cell.mob) share(cell.mob.id, { facing: NAMES[cell.mob.dir || "s"], lift: String(lift) });
      if (cell.passengers) {
        // A boat can also be what shares the cell, for example with water.
        const inBlock = !BOATS.has(cell.id);
        const facing = NAMES[(inBlock ? cell.mob!.dir : cell.dir) || "s"];
        for (const [id, seat] of seatsIn(cell.passengers, facing, inBlock ? lift : 0))
          share(id, seat);
      }
      return entries;
    },
  );
  return { size, blocks };
}

const frameState = (frame: Frame) => ({
  facing: NAMES[frame.dir as Dir],
  item: frame.item || "none",
  ...(frame.potion && { potion_contents: frame.potion }),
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

function blockState(cell: Cell, pos: Vec, at: Lookup): [string, Record<string, string>] {
  const { id, setting } = cell;
  const dir = cell.dir || "s";
  const facing = NAMES[dir];
  const back = NAMES[OPPOSITE[dir]];
  if (MOBS.has(id)) return [id, { facing, lift: "0" }];
  if (LIQUIDS.has(id) && setting) return [id, { level: setting }];
  // A trapdoor takes optional facing (n/e/s/w), half (u = top, default bottom), and * for open.
  if (id.endsWith("_trapdoor")) {
    const turned = cell.dir && !"ud".includes(cell.dir) ? facing : "east";
    const half = cell.dir === "u" || setting.includes("u") ? "top" : "bottom";
    const open = String(setting.includes("*"));
    return [id, { facing: turned, half, open, waterlogged: "false" }];
  }
  if (id.endsWith("_slab")) {
    const type = cell.dir === "u" ? (setting === "d" ? "double" : "top") : "bottom";
    return [id, { type, waterlogged: "false" }];
  }
  if (id.endsWith("_stairs")) return [id, stairState(cell, pos, at)];
  if (id.endsWith("_button")) {
    const face = dir === "u" ? "floor" : dir === "d" ? "ceiling" : "wall";
    return [
      id,
      { face, facing: face === "wall" ? facing : "east", powered: String(setting === "*") },
    ];
  }
  if (id.endsWith("copper_bulb")) return [id, setting === "*" ? { lit: "true" } : {}];
  if (isChest(id)) {
    const half = chestHalf(cell, pos, at);
    return half
      ? [doubleChestId(id, half), { facing }]
      : [id, { facing, type: "single", waterlogged: "false" }];
  }
  if (id === "note_block") return [id, setting === "*" ? { powered: "true" } : {}];
  if (id.endsWith("_wall")) return wallState(id, pos, at);
  if (id.endsWith("_fence")) return fenceState(id, pos, at);
  if (id.endsWith("_pane") || id === "iron_bars") return paneState(id, pos, at);
  if (cell.id === "item_frame" || cell.id === "glow_item_frame")
    return [id, frameState({ id, dir: cell.dir || "s", item: setting.slice(1) })];
  switch (id) {
    case "hopper":
      return [id, { facing, enabled: String(setting !== "-") }];
    // In game, "facing" of a repeater or comparator is its input side.
    case "repeater":
      return [
        id,
        {
          facing: back,
          delay: setting.match(/^[1-4]/)?.[0] ?? "1",
          locked: String(setting.includes("=")),
          powered: String(setting.includes("*")),
        },
      ];
    case "comparator":
      return [
        id,
        {
          facing: back,
          mode: setting.includes("-") ? "subtract" : "compare",
          powered: String(setting.includes("*")),
        },
      ];
    // In game, "facing" of an observer is the side it watches.
    case "observer":
      return [id, { facing: back, powered: "false" }];
    case "redstone_torch": {
      const lit = String(setting !== "-");
      return dir === "u" ? [id, { lit }] : ["redstone_wall_torch", { facing, lit }];
    }
    case "lever": {
      const face = dir === "u" ? "floor" : dir === "d" ? "ceiling" : "wall";
      return [
        id,
        { face, facing: face === "wall" ? facing : "east", powered: String(setting === "*") },
      ];
    }
    case "piston":
    case "sticky_piston": {
      const front = at(pos, STEP3D[dir]);
      const extended =
        setting === "*" || (front?.id === "piston_head" && (!front.dir || front.dir === dir));
      return [id, { facing, extended: String(extended) }];
    }
    case "piston_head":
      return pistonHeadState(cell, pos, at);
    case "dropper":
    case "dispenser":
      return [id, { facing, triggered: String(setting === "*") }];
    case "barrel":
      return [id, { facing: cell.dir ? facing : "up", open: "false" }];
    case "redstone_wire":
      return [
        id,
        {
          ...dustSides(pos, at),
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
      const orientation = crafterOrientation(dir, setting);
      return [id, { orientation, crafting: "false", triggered: String(setting.endsWith("*")) }];
    }
    case "amethyst_cluster":
      return [id, { facing: NAMES[dir || "u"], waterlogged: "false" }];
    case "pointed_dripstone":
      return [id, cell.dir ? { vertical_direction: facing } : {}];
    case "bubble_column":
      return [id, cell.dir ? { drag: String(cell.dir === "d") } : {}];
    case "redstone_lamp":
      return [id, { lit: String(setting === "*") }];
    // Signs, heads and so on: a direction is where it faces.
    default: {
      const turns = cell.dir && blockstateSchema(id).properties.get("facing")?.includes(facing);
      return [id, turns ? { facing } : {}];
    }
  }
}

/** Where stairs face and which half they are in, or undefined for any other block. */
function stairsIn(cell?: Cell): { dir: keyof typeof STEP; top: boolean } | undefined {
  if (!cell?.id.endsWith("_stairs")) return;
  const { facing, half } = cell.rawProps ?? {};
  const dir = (facing?.charAt(0) ?? (cell.dir || "n")) as keyof typeof STEP;
  return { dir, top: half ? half === "top" : cell.setting === "u" };
}

/** Stairs join in a corner like in the game: with stairs across theirs that are in front of or behind them. */
function stairState(cell: Cell, pos: Vec, at: Lookup): Record<string, string> {
  const { dir, top } = stairsIn(cell)!;
  const state = { ...(cell.dir && { facing: NAMES[dir] }), ...(top && { half: "top" }) };
  const beside = (side: Dir) => {
    const found = stairsIn(at(pos, STEP3D[side]));
    return found?.top === top ? found.dir : undefined;
  };
  const left = { n: "w", w: "s", s: "e", e: "n" }[dir as "n" | "e" | "s" | "w"];
  for (const [kind, side] of [
    ["outer", dir],
    ["inner", OPPOSITE[dir]],
  ] as const) {
    const other = beside(side);
    if (!other || other === dir || other === OPPOSITE[dir]) continue;
    // Not if the stairs go on straight at that side.
    if (beside(kind === "outer" ? OPPOSITE[other] : other) === dir) continue;
    return { ...state, shape: `${kind}_${other === left ? "left" : "right"}` };
  }
  return state;
}

/** Which half of a double chest this is, if its other half is beside it and joins back. */
function chestHalf(cell: Cell, pos: Vec, at: Lookup): "left" | "right" | undefined {
  const { type } = cell.rawProps ?? {};
  if (type === "left" || type === "right") return type;
  const join = cell.setting as keyof typeof STEP;
  if (!join) return;
  const [dx, dz] = [STEP[join][0], STEP[join][2]];
  const other = at(pos, [dx, 0, dz]);
  const facing = cell.dir || "s";
  if (other?.id !== cell.id || (other.dir || "s") !== facing) return;
  if (other.setting !== OPPOSITE[join]) return;
  const clockwise = { n: "e", e: "s", s: "w", w: "n" }[facing as keyof typeof STEP];
  return join === clockwise ? "left" : "right";
}

/** Infers facing and sticky/normal type from the piston behind a head when not given explicitly. */
function pistonHeadState(cell: Cell, pos: Vec, at: Lookup): [string, Record<string, string>] {
  let dir: Dir | undefined = cell.dir || undefined;
  let behind: Cell | undefined;
  if (dir) {
    const candidate = at(pos, STEP3D[OPPOSITE[dir]]);
    if (
      (candidate?.id === "piston" || candidate?.id === "sticky_piston") &&
      (candidate.dir || "s") === dir
    )
      behind = candidate;
  } else {
    for (const d of ["e", "w", "u", "d", "n", "s"] as const) {
      const candidate = at(pos, STEP3D[OPPOSITE[d]]);
      if (
        (candidate?.id === "piston" || candidate?.id === "sticky_piston") &&
        (candidate.dir || "s") === d
      ) {
        dir = d;
        behind = candidate;
        break;
      }
    }
  }
  const type = cell.setting === "s" || behind?.id === "sticky_piston" ? "sticky" : "normal";
  return ["piston_head", { facing: NAMES[dir ?? "s"], type, short: "false" }];
}

/** Multipart connection state for walls (post + low/tall sides). */
function wallState(id: string, pos: Vec, at: Lookup): [string, Record<string, string>] {
  const connectsWall = (d: "n" | "e" | "s" | "w", cell?: Cell) =>
    !!cell &&
    (isSturdy(cell) ||
      // An open trapdoor stands upright, against the block it opens away from.
      (cell.id.endsWith("_trapdoor") && cell.dir === d && !!cell.setting?.endsWith("*")) ||
      cell.id.endsWith("_wall") ||
      cell.id.endsWith("_fence_gate") ||
      cell.id.endsWith("_pane") ||
      cell.id === "iron_bars");
  const above = at(pos, [0, 1, 0]);
  const sides: Record<string, string> = { waterlogged: "false" };
  const connected = { n: false, e: false, s: false, w: false };
  for (const d of ["n", "e", "s", "w"] as const) {
    const [dx, , dz] = STEP[d];
    const conn = connectsWall(d, at(pos, [dx, 0, dz]));
    connected[d] = conn;
    const tall =
      conn &&
      !!above &&
      (isSturdy(above) || (above.id.endsWith("_wall") && connectsWall(d, at(pos, [dx, 1, dz]))));
    sides[NAMES[d]] = conn ? (tall ? "tall" : "low") : "none";
  }
  const straight =
    connected.n === connected.s && connected.e === connected.w && (connected.n || connected.e);
  // A post goes on below the post of a wall on top.
  const postAbove =
    above?.id === "redstone_torch" ||
    (above?.id.endsWith("_wall") &&
      wallState(above.id, [pos[0], pos[1] + 1, pos[2]], at)[1].up === "true");
  sides.up = String(!straight || !!postAbove);
  return [id, sides];
}

function fenceState(id: string, pos: Vec, at: Lookup): [string, Record<string, string>] {
  const sides: Record<string, string> = { waterlogged: "false" };
  for (const d of ["n", "e", "s", "w"] as const) {
    const neighbor = at(pos, STEP[d]);
    const conn =
      !!neighbor &&
      (isSturdy(neighbor) || neighbor.id.endsWith("_fence") || neighbor.id.endsWith("_fence_gate"));
    sides[NAMES[d]] = String(conn);
  }
  return [id, sides];
}

function paneState(id: string, pos: Vec, at: Lookup): [string, Record<string, string>] {
  const sides: Record<string, string> = { waterlogged: "false" };
  for (const d of ["n", "e", "s", "w"] as const) {
    const neighbor = at(pos, STEP[d]);
    const conn =
      !!neighbor &&
      (isSturdy(neighbor) ||
        neighbor.id.endsWith("_pane") ||
        neighbor.id === "iron_bars" ||
        neighbor.id.endsWith("_wall"));
    sides[NAMES[d]] = String(conn);
  }
  return [id, sides];
}

const isDust = (cell?: Cell) => cell?.id === "redstone_wire";
const isTopSlab = (cell?: Cell) =>
  !!cell && cell.id.endsWith("_slab") && cell.dir === "u" && cell.setting !== "d";
const isDoubleSlab = (cell?: Cell) =>
  !!cell && cell.id.endsWith("_slab") && cell.dir === "u" && cell.setting === "d";
/** Do walls, fences and panes join to it? Glass counts here, though redstone does not treat it as solid. */
const isSturdy = (cell?: Cell) =>
  isSolid(cell) || cell?.id === "glass" || !!cell?.id.endsWith("_glass");

const isSolid = (cell?: Cell) =>
  !!cell &&
  !NOT_SOLID.has(cell.id) &&
  !(cell.id.endsWith("_slab") && !isDoubleSlab(cell)) &&
  !cell.id.endsWith("_trapdoor") &&
  !cell.id.endsWith("_stairs") &&
  !isChest(cell.id) &&
  !cell.id.endsWith("_glass") &&
  !cell.id.endsWith("_fence") &&
  !cell.id.endsWith("_wall") &&
  !cell.id.endsWith("_button") &&
  !cell.id.endsWith("_sign") &&
  !cell.id.endsWith("_carpet") &&
  !cell.id.endsWith("_pressure_plate");

/** Does dust lying on the `from` side of this neighbour point into it? */
function connects(cell: Cell | undefined, from: Dir) {
  if (!cell) return false;
  if (
    ["redstone_wire", "redstone_torch", "redstone_block", "lever", "comparator", "target"].includes(
      cell.id,
    ) ||
    cell.id.endsWith("_button")
  )
    return true;
  if (cell.id === "detector_rail") return true;
  if (cell.id === "repeater") return cell.dir === from || cell.dir === OPPOSITE[from];
  return cell.id === "observer" && cell.dir === from;
}

function dustSides(pos: Vec, at: Lookup) {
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
      (isSolid(beside) ||
        beside?.id === "glass" ||
        beside?.id.endsWith("_glass") ||
        isTopSlab(beside)) &&
      !isSolid(at(pos, [0, 1, 0]));
    const drops = isDust(at(pos, [dx, -1, dz])) && !isSolid(beside);
    if (climbs) sides[NAMES[d]] = "up";
    else if (connects(beside, OPPOSITE[d]) || drops) sides[NAMES[d]] = "side";
    else continue;
    connected.push(d);
  }
  // Dust with a single connection forms a straight line, and dust without any a cross, which powers every side.
  if (connected.length === 0) for (const side in sides) sides[side] = "side";
  if (connected.length === 1 && sides[NAMES[OPPOSITE[connected[0]]]] === "none")
    sides[NAMES[OPPOSITE[connected[0]]]] = "side";
  return sides;
}
