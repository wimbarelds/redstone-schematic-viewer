// What it takes to build a schematic: each kind of block, its symbols and how many are needed.
import type { Cell } from "../language/cell";

export interface Material {
  id: string;
  name: string;
  /** The `legend:` symbols that stand for it. Blocks written out in full have none. */
  symbols: string[];
  count: number;
}

const NAMES: Record<string, string> = {
  comparator: "Redstone comparator",
  redstone_wire: "Redstone dust",
  repeater: "Redstone repeater",
  tnt: "TNT",
  tnt_minecart: "TNT minecart",
};

/** What nobody has to collect, so it is left out of the list. */
const IGNORED = new Set(["air", "cave_air", "void_air", "bedrock"]);

/** Block states that stand for several of an item in one block. */
const PILES = ["candles", "eggs", "pickles"];

export const materialName = (id: string) =>
  NAMES[id] ?? (id[0].toUpperCase() + id.slice(1)).replaceAll("_", " ");

/** How many of its item a block takes. */
function itemsIn({ id, dir, setting, rawProps = {} }: Cell): number {
  // An extended piston makes its own head, and doors, beds and tall plants are placed as one.
  if (id === "piston_head") return 0;
  if (rawProps.half === "upper" || rawProps.part === "head") return 0;
  if (id.endsWith("_slab")) {
    const double = rawProps.type ? rawProps.type === "double" : dir === "u" && setting === "d";
    return double ? 2 : 1;
  }
  const pile = PILES.find((property) => rawProps[property]);
  return pile ? Number(rawProps[pile]) || 1 : 1;
}

/** In the order of the legend, followed by anything that is not in it. */
export function listMaterials(cells: Cell[], legend: Map<string, string>): Material[] {
  const materials = new Map<string, Material>();
  const material = (id: string) => {
    let found = materials.get(id);
    if (!found) materials.set(id, (found = { id, name: materialName(id), symbols: [], count: 0 }));
    return found;
  };
  for (const [symbol, id] of legend) {
    const { symbols } = material(id);
    if (symbol !== id) symbols.push(symbol);
  }
  for (const cell of cells) {
    if (cell.sample) continue;
    material(cell.id).count += itemsIn(cell);
    // These share the cell with the block.
    if (cell.cart) material(cell.cart.id).count++;
    if (cell.frame) material(cell.frame.id).count++;
    if (cell.mob) material(cell.mob.id).count++;
    for (const id of cell.passengers ?? []) material(id).count++;
  }
  return [...materials.values()].filter(({ id }) => !IGNORED.has(id));
}

/** Whether a cell holds this block, alone or along with another. */
export const holds = (cell: Cell, id: string) =>
  [cell.id, cell.cart?.id, cell.frame?.id, cell.mob?.id, ...(cell.passengers ?? [])].includes(id);
