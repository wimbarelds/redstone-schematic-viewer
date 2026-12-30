// The parts of the schematic that is open, as Build and the scene use them: what each is, and which blocks are in it.
import type {
  BuildNode,
  ComposeItemNode,
  DocumentNode,
  SliceNode,
  SubcomponentNode,
} from "../language/ast";
import { PART_SEPARATOR, type ComposedScene, type ScenePart } from "../language/compose";

export type PartKind = "whole" | "slice" | "shape" | "subcomponent" | "import" | "block" | "layers";

export interface PartNode {
  /** Its key after those of the parts around it, as in the `part` of a block. The whole schematic has none. */
  path: string;
  label: string;
  kind: PartKind;
  /** How often it is repeated. None if it places nothing. */
  copies: number;
  parent?: PartNode;
  /** An import has none here: what is inside it belongs to its own schematic. */
  children: PartNode[];
  /** What places it, if that can be changed. */
  item?: ComposeItemNode;
  /** What the items next to it are in. */
  owner?: BuildNode | SubcomponentNode;
  defines?: ScenePart["defines"];
  /** The slice that it is, with the layers of it that it is for: all of them, unless it is labelled layers. */
  slice?: SliceNode;
  layers?: number[];
  /** The path of the schematic that it comes from, for an import. */
  from?: string;
}

export interface PartsModel {
  root: PartNode;
  byPath: Map<string, PartNode>;
}

const hasOption = (item: ComposeItemNode, ...keys: string[]) =>
  Boolean(item.options?.entries.some(({ key }) => keys.includes(key)));

/** A subcomponent that is nothing but one slice, which then is what there is to change about it. */
function soleSlice({ items }: { items: ComposeItemNode[] }): SliceNode | undefined {
  const [sole, ...others] = items;
  if (!sole || others.length || sole.kind !== "slice" || sole.label || sole.when) return undefined;
  return hasOption(sole, "repeat", "rotate", "flip") ? undefined : sole;
}

function kindOf({ defines, layers, from }: ScenePart): PartKind {
  if (layers) return "layers";
  if (defines) return defines.kind;
  return from ? "import" : "block";
}

export function readParts(doc: DocumentNode, scene: Pick<ComposedScene, "parts">): PartsModel {
  const byPath = new Map<string, PartNode>();

  function read(
    parts: ScenePart[],
    parent: PartNode,
    owner?: BuildNode | SubcomponentNode,
  ): PartNode[] {
    const unnamed = { slice: 0, shape: 0 };
    return parts.map((part) => {
      const { key, label, copies, item, defines, layers, from } = part;
      const isWritten = item?.kind === "slice" || item?.kind === "shape";
      const inline = isWritten && !item.label ? item.kind : undefined;
      const node: PartNode = {
        path: parent.path ? parent.path + PART_SEPARATOR + key : key,
        label: inline ? `${inline} ${++unnamed[inline]}` : label,
        kind: kindOf(part),
        copies,
        parent,
        children: [],
        item,
        owner,
        defines,
        layers,
        from,
      };
      if (defines?.kind === "slice") node.slice = defines;
      else if (defines?.kind === "subcomponent") node.slice = soleSlice(defines);
      byPath.set(node.path, node);
      if (!from)
        node.children = read(
          part.children,
          node,
          defines?.kind === "subcomponent" ? defines : undefined,
        );
      return node;
    });
  }

  const root: PartNode = {
    path: "",
    label: doc.title || "Untitled",
    kind: "whole",
    copies: 1,
    children: [],
  };
  // Of a schematic that is one slice, the labelled layers of that slice are its parts.
  const single = doc.build
    ? soleSlice(doc.build)
    : !doc.shapes.length && !doc.subcomponents.length && doc.slices.length === 1
      ? doc.slices[0]
      : undefined;
  root.children = read(scene.parts, root, doc.build);
  if (single && root.children.every(({ layers }) => layers)) root.slice = single;
  byPath.set("", root);
  return { root, byPath };
}

/** The part that is the slice, or that only has the slice in it: what "Edit slice" opens for a part. */
export function sliceIn(node: PartNode): PartNode | undefined {
  if (node.slice) return node;
  const [only, ...others] = node.children;
  return only && !others.length && node.kind === "whole" ? sliceIn(only) : undefined;
}

/** How many parts there are around it, which is where its copy is in the `copies` of a block. */
export const depthOf = (path: string) => (path ? path.split(PART_SEPARATOR).length - 1 : -1);

/** Can you go inside, to see only that? */
export const canEnter = (node: PartNode | undefined): node is PartNode =>
  Boolean(node && node.kind !== "whole" && node.kind !== "block" && node.copies > 0);

/** A part, and which copies of it and of the parts around it, by depth. Without a number it is all of them. */
export interface Spot {
  path: string;
  at: ReadonlyArray<number | undefined>;
}

/** One copy of a part: the one that was chosen of it and of each part around it, or else the first. */
export function spotOf(node: PartNode, chosen: ReadonlyMap<string, number>): Spot {
  const at: Array<number | undefined> = [];
  for (let one: PartNode | undefined = node; one?.path; one = one.parent)
    at.unshift(one.copies > 1 ? Math.min(chosen.get(one.path) ?? 0, one.copies - 1) : undefined);
  return { path: node.path, at };
}

interface InPart {
  part?: string;
  copies?: readonly number[];
}

export function isIn({ part, copies }: InPart, { path, at }: Spot) {
  if (!path) return true;
  if (part !== path && !part?.startsWith(path + PART_SEPARATOR)) return false;
  return at.every((n, i) => n === undefined || copies?.[i] === undefined || copies[i] === n);
}

/** The part right inside another one that a block is in, with its copy. */
export function childAt({ part = "", copies }: InPart, level: string) {
  if (level && !part.startsWith(level + PART_SEPARATOR)) return undefined;
  const start = level ? level.length + 1 : 0;
  if (part.length <= start) return undefined;
  const end = part.indexOf(PART_SEPARATOR, start);
  const path = end < 0 ? part : part.slice(0, end);
  return { path, copy: copies?.[depthOf(path)] ?? 0 };
}

/** From the outside in, with the part itself last and without the whole. */
export function pathTo(node: PartNode): PartNode[] {
  return node.parent ? [...pathTo(node.parent), node] : [];
}
