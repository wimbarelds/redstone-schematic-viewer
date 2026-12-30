import type { Cell, Note } from "../cell";
import type {
  ComposeItemNode,
  Diagnostic,
  ShapeNode,
  SignedAxis,
  SliceNode,
  Span,
  SubcomponentNode,
} from "../ast";
import type { Value } from "../expr";

export type Vec = [number, number, number];

export interface AABB {
  min: Vec;
  max: Vec;
}

export interface CellProvenance {
  /** Span of the cell token inside its `slice` row. */
  cellSpan?: Span;
  /** Span of the enclosing `| ... |` row in the `slice`. */
  rowSpan?: Span;
  /** Span of the enclosing `slice` block. */
  sliceSpan?: Span;
  /** Name of the root `slice` (if named). */
  sliceName?: string;
  /** Root `legend:` symbol used to create this block (e.g. "Ob", "Rp"). */
  legendSymbol?: string;
  /** Start offset of the `legend:` entry (root or subcomponent) that named this block. */
  legendStart?: number;
  /** Root `subcomponent` names in the call chain that produced this block. */
  subcomponentNames?: string[];
  /** Root `imports:` alias that imported this block. */
  importAlias?: string;
  /** Root `insert` statement spans (in `build:` or local `subcomponent`s) that placed this block. */
  insertSpans?: Span[];
}

export interface PlacedCell {
  pos: Vec;
  cell: Cell;
  /** True on the representative copy (so note badges don't duplicate across repeats). */
  primarySlice: boolean;
  /** Top-level `build:` instance ID that produced this block (for 3D selection & sync). */
  instanceId: string;
  /** Source AST provenance in the root document (for editor caret -> 3D highlighting). */
  provenance?: CellProvenance;
  /** The keys of the parts it belongs to, from the outside in: see `ScenePart`. */
  part?: string;
  /** For each of those parts, which of its copies it is in, from 0. */
  copies?: readonly number[];
}

/** One `insert`, inline slice or shape, or labelled layers of a slice, with the parts that it is made of. */
export interface ScenePart {
  /** Tells it from the other parts next to it. */
  key: string;
  label: string;
  copies: number;
  children: ScenePart[];
  /** Its label, the name in its definition, or else where it is placed. Not for what is written in another schematic. */
  source?: Span;
  /** The rest is only there for what is written in this schematic. This is what places it. */
  item?: ComposeItemNode;
  /** What it is made of, if that is written in this schematic too. */
  defines?: SliceNode | ShapeNode | SubcomponentNode;
  /** For labelled layers: which layers of the slice those are. */
  layers?: number[];
  /** The path of the schematic that it comes from, if that is another one. */
  from?: string;
}

/** Joins the keys of nested parts into the path of a block. */
export const PART_SEPARATOR = "\n";

export interface PlacedInstance {
  id: string;
  target: string;
  /** What `as "..."` calls it. */
  label?: string;
  astNode: ComposeItemNode;
  bounds: AABB;
  copyCount: number;
  resolvedParams: Record<string, Value>;
  children: PlacedInstance[];
}

export interface ResolvedParam {
  name: string;
  value: Value;
  defaultValue: Value;
  min?: number;
  max?: number;
  step?: number;
  options?: Value[];
  span: Span;
}

export interface ComposeOptions {
  paramOverrides?: Record<string, Value>;
  resolveSchematic?: (path: string) => import("../ast").DocumentNode | undefined;
  isBlock?: (id: string) => boolean;
  isItem?: (id: string) => boolean;
  /** The states of a block, with the values that each can have. Without this they are not checked. */
  statesOf?: (id: string) => Map<string, string[]>;
}

export interface ComposedScene {
  size: Vec;
  /** Where the scene's [0, 0, 0] lies in the coordinates that `at:` is written in. */
  origin: Vec;
  cells: PlacedCell[];
  /**
   * What other parts replaced or emptied, for each place as in `keyOf`: from the bottom up, below the block in
   * `cells`. Where a part left nothing, that is air.
   */
  covered: Map<string, PlacedCell[]>;
  instances: PlacedInstance[];
  parts: ScenePart[];
  params: ResolvedParam[];
  derived: Record<string, Value>;
  legend: Map<string, string>;
  notes: Map<number, Note>;
  errors: Diagnostic[];
  warnings: Diagnostic[];
}

// ---------------------------------------------------------------------------
// Internal 3D volume representation (min-normalized to [0, 0, 0])
// ---------------------------------------------------------------------------

export interface VolumeCell {
  pos: Vec;
  cell: Cell;
  primarySlice: boolean;
  instanceId: string;
  provenance?: CellProvenance;
  part?: string;
  copies?: readonly number[];
}

export interface Volume {
  size: Vec;
  /** Set by containers: what was subtracted to bring the contents to [0, 0, 0]. */
  origin?: Vec;
  cells: Map<string, VolumeCell>;
  /** See `ComposedScene`. */
  covered?: Map<string, VolumeCell[]>;
  /** Exact per-placed-item bounding boxes (so diagonal/L-shaped shapes keep tight bounds). */
  boxes: Array<{ label: string; aabb: AABB }>;
  /** Implicit repeat axis (e.g. "z" for plane: xy, or the stack axis of a subcomponent). */
  implicitAxis?: SignedAxis;
  /** Notes attached to cells inside this volume, keyed by local note number. */
  notes: Map<number, Note>;
  /** Legend entries used by this volume (blockId -> symbol or auto-symbol). */
  legend: Map<string, string>;
  instances: PlacedInstance[];
  /** It is the block "air" itself, and not just a part with empty cells. */
  isAir?: boolean;
  /** What it is made of, if it is more than a single slice or block. */
  parts?: ScenePart[];
}

export const MAX_REPEAT_COPIES = 16_384;
/** Nested repeats multiply, so the total is limited too. */
export const MAX_BLOCKS = 50_000;
/** Parts within parts multiply as well, even if they are empty. */
export const MAX_INSERTS = 20_000;
export const HORIZONTAL = "nesw";
export const ALL_DIRS = "neswud";

export const keyOf = (x: number, y: number, z: number) => `${x},${y},${z}`;

/** Changes all blocks of a volume, and those that they cover. The new places have to differ from each other. */
export function mapCells(
  { cells, covered }: Pick<Volume, "cells" | "covered">,
  change: (vc: VolumeCell) => VolumeCell,
): Pick<Volume, "cells" | "covered"> {
  const changed = new Map<string, VolumeCell>();
  for (const vc of cells.values()) {
    const next = change(vc);
    changed.set(keyOf(...next.pos), next);
  }
  if (!covered?.size) return { cells: changed };
  const below = new Map<string, VolumeCell[]>();
  for (const list of covered.values()) {
    const next = list.map(change);
    below.set(keyOf(...next[0]!.pos), next);
  }
  return { cells: changed, covered: below };
}

/** Moves all blocks of a volume, and those that they cover. */
export const shiftCells = (vol: Pick<Volume, "cells" | "covered">, [dx, dy, dz]: Vec) =>
  mapCells(vol, (vc) => ({ ...vc, pos: [vc.pos[0] + dx, vc.pos[1] + dy, vc.pos[2] + dz] }));

export function withProvenance(
  vol: Volume,
  patch: {
    subcomponentName?: string;
    importAlias?: string;
    insertSpan?: Span;
  },
): Volume {
  const cells = mapCells(vol, (vc) => {
    const prev = vc.provenance ?? {};
    const subcomponentNames = patch.subcomponentName
      ? prev.subcomponentNames
        ? [...prev.subcomponentNames, patch.subcomponentName]
        : [patch.subcomponentName]
      : prev.subcomponentNames;
    const insertSpans = patch.insertSpan
      ? prev.insertSpans
        ? [...prev.insertSpans, patch.insertSpan]
        : [patch.insertSpan]
      : prev.insertSpans;
    return {
      ...vc,
      provenance: {
        ...prev,
        ...(subcomponentNames ? { subcomponentNames } : {}),
        ...(patch.importAlias ? { importAlias: patch.importAlias } : {}),
        ...(insertSpans ? { insertSpans } : {}),
      },
    };
  });
  return { ...vol, ...cells };
}

/** Locks these blocks, so that the pointer goes through them, or unlocks them. */
export function withLocked(vol: Volume, locked: boolean): Volume {
  return {
    ...vol,
    ...mapCells(vol, (vc) => ({ ...vc, cell: { ...vc.cell, locked } })),
  };
}

export function aabbIntersects(a: AABB, b: AABB): boolean {
  return (
    a.min[0] <= b.max[0] &&
    b.min[0] <= a.max[0] &&
    a.min[1] <= b.max[1] &&
    b.min[1] <= a.max[1] &&
    a.min[2] <= b.max[2] &&
    b.min[2] <= a.max[2]
  );
}

export function pointInAabb(p: Vec, b: AABB): boolean {
  return (
    p[0] >= b.min[0] &&
    p[0] <= b.max[0] &&
    p[1] >= b.min[1] &&
    p[1] <= b.max[1] &&
    p[2] >= b.min[2] &&
    p[2] <= b.max[2]
  );
}

export function shiftAabb(aabb: AABB, [dx, dy, dz]: Vec): AABB {
  return {
    min: [aabb.min[0] + dx, aabb.min[1] + dy, aabb.min[2] + dz],
    max: [aabb.max[0] + dx, aabb.max[1] + dy, aabb.max[2] + dz],
  };
}

export function unionAabbs(boxes: AABB[]): AABB {
  if (boxes.length === 0) return { min: [0, 0, 0], max: [0, 0, 0] };
  let minX = Infinity,
    minY = Infinity,
    minZ = Infinity;
  let maxX = -Infinity,
    maxY = -Infinity,
    maxZ = -Infinity;
  for (const b of boxes) {
    if (b.min[0] < minX) minX = b.min[0];
    if (b.min[1] < minY) minY = b.min[1];
    if (b.min[2] < minZ) minZ = b.min[2];
    if (b.max[0] > maxX) maxX = b.max[0];
    if (b.max[1] > maxY) maxY = b.max[1];
    if (b.max[2] > maxZ) maxZ = b.max[2];
  }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}
