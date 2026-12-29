// Writes out what a schematic comes down to: every block with its full state, layer by layer from the top down,
// without names, logic or shorthand. The same blocks and notes always give the same text, however they were written.
import { CARTS } from "../minecraft/models/carts";
import { doubleChestId } from "../minecraft/models/chests";
import { frameOf, FRAMES, type Frame } from "../minecraft/models/frames";
import { MOBS } from "../minecraft/models/mobs";
import { resolveBlocks, type PlacedBlock } from "../minecraft/blocks";
import { writeItem } from "../minecraft/titles";
import { blockstateSchema } from "../minecraft/resources";
import type { ComposedScene, ResolvedParam } from "./compose";
import type { Cell, Note } from "./cell";
import type { Value } from "./expr";

/** A block as in the game's own commands, with every state that it has. */
function writeBlock({ id, properties }: Pick<PlacedBlock, "id" | "properties">): string {
  const { properties: known, defaults } = blockstateSchema(id);
  const states = [...known.keys()]
    .sort()
    .map((name) => [name, properties[name] ?? defaults[name]] as const)
    .filter(([, value]) => value !== undefined);
  return id + (states.length ? `[${states.map((state) => state.join("=")).join(",")}]` : "");
}

const writeFrame = ({ id, dir, item, potion }: Frame) =>
  `${id}:${dir}${item && `=${writeItem({ id: item, potion })}`}`;

/** The parts of a cell, each starting with the id of its block. What is made up here has no states to write. */
function partsOf({ id, properties, cell }: PlacedBlock): string[] {
  const facing = (properties.facing ?? "south").charAt(0);
  const { cart, frame, mob } = cell;
  const riders = [
    ...(frame ? [writeFrame(frame)] : []),
    ...(mob ? [`${mob.id}:${mob.dir || "s"}`] : []),
  ];
  if (CARTS.has(id)) {
    const written = `${id}:${properties.axis === "z" ? "n" : "e"}`;
    return cart ? [writeBlock({ id: cell.id, properties }), written] : [written];
  }
  if (MOBS.has(id)) return [`${id}:${facing}`];
  const own = frameOf(cell);
  if (own && FRAMES.has(id)) return [writeFrame({ ...own, dir: facing })];
  // The one on a wall is another block in the game, but not here.
  if (id === "redstone_torch" || id === "redstone_wall_torch") {
    const side = id === "redstone_torch" ? "u" : facing;
    return [`redstone_torch:${side}[lit=${properties.lit}]`, ...riders];
  }
  const half = (["left", "right"] as const).find((side) => doubleChestId(cell.id, side) === id);
  const block = half
    ? { id: cell.id, properties: { ...properties, type: half } }
    : { id, properties };
  return [writeBlock(block), ...riders];
}

const writeNote = ({ text, inventory, passengers }: Note): string => {
  const list = (ids: string[]) => `[${ids.join(", ")}]`;
  const contents = [
    ...(inventory
      ? [
          `{ inventory: ${list(
            inventory.map((slot) =>
              slot === "disabled" ? "null" : slot ? `"${writeItem(slot)}:${slot.count}"` : '""',
            ),
          )} }`,
        ]
      : []),
    ...(passengers ? [`{ passengers: ${list(passengers.map((id) => `"${id}"`))} }`] : []),
  ];
  return [...contents, text].filter(Boolean).join(" ");
};

const isEmpty = (cell: Cell) => cell.id === "air" && !cell.notes.length;

/** The block in each place. When several share it, this is the one that the rest shares it with. */
function blocksByPlace(scene: ComposedScene): Map<string, PlacedBlock> {
  const blocks = new Map<string, PlacedBlock>();
  for (const block of resolveBlocks(scene.cells, scene.size).blocks) {
    const place = block.pos.join();
    if (!isEmpty(block.cell) && !blocks.has(place)) blocks.set(place, block);
  }
  return blocks;
}

/** What is in each place, as `simplify` writes it, with every note on a line below it. */
export function listBlocks(scene: ComposedScene): Map<string, string> {
  return new Map(
    [...blocksByPlace(scene).values()].map((block) => {
      const notes = block.cell.notes.flatMap((number) => scene.notes.get(number) ?? []);
      const place = block.pos.map((v, axis) => v + scene.origin[axis]!).join();
      return [place, [partsOf(block).join("+"), ...new Set(notes.map(writeNote))].join("\n")];
    }),
  );
}

/** The text of a scene in its simplest form, without a title. */
export function simplify(scene: ComposedScene): string {
  const blocks = blocksByPlace(scene);
  if (!blocks.size) return "build:\n";
  const along = (axis: 0 | 1 | 2) => {
    let [from, to] = [Infinity, -Infinity];
    for (const { pos } of blocks.values()) {
      from = Math.min(from, pos[axis]);
      to = Math.max(to, pos[axis]);
    }
    return Array.from({ length: to - from + 1 }, (_, i) => from + i);
  };
  const [xs, ys, zs] = [along(0), along(1), along(2)];

  // Notes get new numbers in the order that they are read in, and those that say the same become one.
  const notes = new Map<string, number>();
  const ids = new Set<string>();
  const writeCell = (block?: PlacedBlock) => {
    if (!block) return ".";
    const parts = partsOf(block);
    for (const part of parts) ids.add(part.match(/^\w+/)![0]);
    const numbers = block.cell.notes.flatMap((number) => {
      const note = scene.notes.get(number);
      if (!note) return [];
      const text = writeNote(note);
      if (!notes.has(text)) notes.set(text, notes.size + 1);
      return [notes.get(text)!];
    });
    return [parts.join("+"), ...new Set(numbers)].join(" ");
  };
  const layers = ys.toReversed().map((y) => {
    const rows = zs.map((z) => xs.map((x) => writeCell(blocks.get([x, y, z].join()))));
    const widths = xs.map((_, column) => Math.max(...rows.map((row) => row[column]!.length)));
    return rows
      .map((row) => `    | ${row.map((cell, i) => cell.padEnd(widths[i]!)).join(" | ")} |`)
      .join("\n");
  });
  const legend = [...ids].sort().map((id) => `  ${id} = ${id}`);
  const footnotes = [...notes].map(([text, number]) => `  ${number} = ${text}`);
  return [
    `legend:\n${legend.join("\n")}`,
    `build:\n  slice { plane: xz }:\n${layers.join("\n\n")}`,
    ...(footnotes.length ? [`notes:\n${footnotes.join("\n")}`] : []),
  ]
    .join("\n\n")
    .concat("\n");
}

/** The values worth trying for each param: its limits, its options, or on and off. */
export function valuesToTry(params: ResolvedParam[]): Array<Record<string, Value>> {
  return params.flatMap(({ name, defaultValue, min, max, options }) => {
    const values = options ?? (typeof defaultValue === "boolean" ? [!defaultValue] : [min, max]);
    return [...new Set(values)]
      .filter((value) => value !== undefined && value !== defaultValue)
      .map((value) => ({ [name]: value as Value }));
  });
}
