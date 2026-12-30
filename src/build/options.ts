// The options of an item as they are written, for as far as those are plain values and not formulas.
import type { ComposeItemNode, ExprNode, OptionsBagNode, Plane, SliceNode } from "../language/ast";
import type { ScenePart } from "../language/compose";

export type Degrees = 0 | 90 | 180 | 270;

export const hasKey = (bag: OptionsBagNode | undefined, key: string) =>
  Boolean(bag?.entries.some((entry) => entry.key === key));

export const optionOf = (bag: OptionsBagNode | undefined, key: string) =>
  bag?.entries.find((entry) => entry.key === key)?.value;

export function readNumber(node: ExprNode): number | undefined {
  if (node.kind === "number") return node.value;
  if (node.kind === "unary" && node.op === "-" && node.operand.kind === "number")
    return -node.operand.value;
  return undefined;
}

const wordOf = (node: ExprNode) =>
  node.kind === "ident" ? node.name : node.kind === "string" ? node.value : undefined;

/** Whether an item is locked where it is placed, and without that. Undefined for a formula. */
export function readLock({ options, ...item }: ComposeItemNode, defines?: ScenePart["defines"]) {
  const read = (bag: OptionsBagNode | undefined, usual: boolean) => {
    const node = optionOf(bag, "locked");
    return !node ? usual : node.kind === "boolean" ? node.value : undefined;
  };
  // An `insert` goes before what the slice or shape says itself.
  const isDefined = item.kind === "insert" && defines && defines.kind !== "subcomponent";
  const usual = (isDefined && read(defines.options, false)) || false;
  return { locked: read(options, usual), usual };
}

/** The way a slice lies. Without one it stands up, seen from the front. */
export function planeOf({ options }: Pick<SliceNode, "options">): Plane {
  const node = optionOf(options, "plane");
  const word = node && wordOf(node)?.toLowerCase();
  if (word === "yz") return "zy";
  return word === "xz" || word === "zy" ? word : "xy";
}

/** A turn, clockwise as seen from above. Undefined for a formula. */
export function readDegrees(node: ExprNode | undefined): Degrees | undefined {
  if (!node) return 0;
  if (node.kind === "angle") return node.degrees;
  const [, digits, way] = (node.kind === "number"
    ? String(node.value)
    : (wordOf(node) ?? "")
  ).match(/^(\d+)(ccw|cw)?$/i) ?? [undefined, ""];
  const degrees = Number(digits);
  if (!digits || ![0, 90, 180, 270].includes(degrees)) return undefined;
  return (way?.toLowerCase() === "ccw" ? (360 - degrees) % 360 : degrees) as Degrees;
}

/** The axes that it is mirrored along. Undefined for a formula. */
export function readFlips(node: ExprNode | undefined): Set<"x" | "z"> | undefined {
  const words = (!node ? [] : node.kind === "array" ? node.elements : [node]).map(wordOf);
  if (words.some((word) => word !== "x" && word !== "z")) return undefined;
  return new Set(words as Array<"x" | "z">);
}

export interface Repeats {
  x: number;
  y: number;
  z: number;
}

/** How often it is repeated along each axis. Undefined if that is not three plain numbers, as in a formula or a list. */
export function readRepeats(node: ExprNode | undefined): Repeats | undefined {
  const all: Repeats = { x: 1, y: 1, z: 1 };
  if (!node) return all;
  if (node.kind !== "object") return undefined;
  for (const { key, value } of node.entries) {
    if ((key !== "x" && key !== "y" && key !== "z") || value.kind !== "number") return undefined;
    all[key] = value.value;
  }
  return all;
}

export function writeRepeats(repeats: Repeats): string | null {
  const parts = (["x", "y", "z"] as const).filter((axis) => repeats[axis] !== 1);
  return parts.length ? `{ ${parts.map((axis) => `${axis}: ${repeats[axis]}`).join(", ")} }` : null;
}
