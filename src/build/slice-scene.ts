// The blocks of a slice on their own, by the cell that each is in, to show it flat as it is in the text.
import { resolveBlocks, type PlacedBlock, type Vec } from "../minecraft/blocks";
import { composeDocument, type ComposeOptions } from "../language/compose";
import type { DocumentNode, Plane, SliceNode } from "../language/ast";
import type { PartNode } from "./parts-model";

/** Where the directions of the game are as you look at a slice. */
export type Way = "right" | "left" | "up" | "down" | "to" | "from";
export const WAYS: Record<Plane, Record<Way, string>> = {
  xy: { right: "east", left: "west", up: "up", down: "down", to: "south", from: "north" },
  zy: { right: "south", left: "north", up: "up", down: "down", to: "west", from: "east" },
  xz: { right: "east", left: "west", up: "north", down: "south", to: "up", from: "down" },
};
export const SAY: Record<Way, string> = {
  right: "to the right",
  left: "to the left",
  up: "up",
  down: "down",
  to: "towards you",
  from: "away from you",
};

export interface SliceCell {
  row: number;
  col: number;
  block: PlacedBlock;
}

/** The options that say how it is, rather than where it goes. */
const KEPT = new Set(["plane", "stack", "locked"]);

/** The slice as the only thing there is, with what can be used in it. */
function alone(doc: DocumentNode, node: PartNode, slice: SliceNode): DocumentNode {
  const legend = [...doc.legend];
  const params = [...doc.params];
  const derived = [...doc.derived];
  for (let part: PartNode | undefined = node; part; part = part.parent) {
    if (part.defines?.kind !== "subcomponent") continue;
    legend.push(...(part.defines.legend ?? []));
    params.push(...(part.defines.params ?? []));
    derived.push(...(part.defines.derived ?? []));
  }
  const { options, span } = slice;
  const entries = options?.entries.filter(({ key }) => KEPT.has(key));
  const item: SliceNode = {
    ...slice,
    name: undefined,
    label: undefined,
    layerLabels: undefined,
    options: options && entries?.length ? { ...options, entries } : undefined,
  };
  return { ...doc, legend, params, derived, build: { kind: "build", items: [item], span } };
}

/**
 * The blocks of all layers of a slice. `placed` are those of the copy on show in the schematic: if that is not turned,
 * its blocks also show how they are joined to what is around the slice.
 */
export function readSlice(
  doc: DocumentNode,
  node: PartNode,
  slice: SliceNode,
  options: ComposeOptions,
  placed: PlacedBlock[],
): SliceCell[][] {
  const scene = composeDocument(alone(doc, node, slice), options);
  const { blocks } = resolveBlocks(scene.cells, scene.size);
  const real = new Map(placed.map((block) => [block.provenance?.cellSpan?.start, block]));
  const steps = new Set(
    blocks.flatMap((block) => {
      const other = real.get(block.provenance?.cellSpan?.start);
      return other ? [other.pos.map((n, i) => n - block.pos[i]).join()] : [];
    }),
  );
  const isTurned = steps.size !== 1;

  const places = new Map<number, [layer: number, row: number, col: number]>();
  slice.layers.forEach((rows, layer) =>
    rows.forEach(({ cells }, row) =>
      cells.forEach(({ span }, col) => places.set(span.start, [layer, row, col])),
    ),
  );
  const layers: SliceCell[][] = slice.layers.map(() => []);
  for (const block of blocks) {
    const start = block.provenance?.cellSpan?.start;
    const place = start === undefined ? undefined : places.get(start);
    if (!place) continue;
    const [layer, row, col] = place;
    // Each copy can have other blocks, by the params that it is given.
    const same = (!isTurned && real.get(start)) || block;
    layers[layer].push({ row, col, block: same });
  }
  return layers;
}

/** Where a cell of a layer is, for a slice that is not turned. The lowest of `rows` rows is at the bottom. */
export function placeOf(plane: Plane, rows: number, row: number, col: number): Vec {
  if (plane === "xz") return [col, 0, row];
  const y = rows - 1 - row;
  return plane === "zy" ? [0, y, col] : [col, y, 0];
}

/** The camera that looks at it the way it is in the text. */
export const LOOK: Record<Plane, { yaw: number; pitch: number }> = {
  xy: { yaw: 0, pitch: 0 },
  zy: { yaw: Math.PI / 2, pitch: 0 },
  xz: { yaw: 0, pitch: Math.PI / 2 },
};
