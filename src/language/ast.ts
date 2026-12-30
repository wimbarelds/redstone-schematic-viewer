/** Source span (UTF-16 offsets and 1-based line/column) for diagnostics and surgical AST edits. */
import type { Attributes } from "./tags";

export interface Span {
  start: number;
  end: number;
  line: number;
  col: number;
}

export interface Diagnostic {
  message: string;
  span?: Span;
  /** Optional quick-fix identifier surfaced in the UI. */
  fix?: "section-order";
}

// ---------------------------------------------------------------------------
// Expression AST
// ---------------------------------------------------------------------------

export type BinaryOp =
  | "||"
  | "&&"
  | "=="
  | "!="
  | "<"
  | "<="
  | ">"
  | ">="
  | "+"
  | "-"
  | "*"
  | "/"
  | "%";

export type UnaryOp = "-" | "!";

export type ScopeQualifier = "inner" | "outer" | "global";

export type ExprNode =
  | { kind: "number"; value: number; span: Span }
  | { kind: "string"; value: string; span: Span }
  | { kind: "boolean"; value: boolean; span: Span }
  | { kind: "null"; span: Span }
  | { kind: "ident"; name: string; span: Span }
  | { kind: "scoped-ident"; scope: ScopeQualifier; name: string; span: Span }
  /** A block as in a slice, with what shares its cell: `Sa:u`, `Cb[lit=true]`, `Cf:e+Ar:n`. */
  | { kind: "cell"; blocks: Array<{ name: string; nameSpan: Span; state: string }>; span: Span }
  | { kind: "placeholder"; span: Span }
  | { kind: "angle"; degrees: 0 | 90 | 180 | 270; raw: string; span: Span }
  | { kind: "unary"; op: UnaryOp; operand: ExprNode; span: Span }
  | { kind: "binary"; op: BinaryOp; left: ExprNode; right: ExprNode; span: Span }
  | {
      kind: "conditional";
      condition: ExprNode;
      whenTrue: ExprNode;
      whenFalse: ExprNode;
      span: Span;
    }
  | { kind: "pipe"; left: ExprNode; right: ExprNode; span: Span }
  | { kind: "call"; callee: string; calleeSpan: Span; args: ExprNode[]; span: Span }
  | { kind: "array"; elements: ExprNode[]; span: Span }
  | { kind: "index"; list: ExprNode; index: ExprNode; span: Span }
  | { kind: "object"; entries: ObjectEntryNode[]; span: Span };

export interface ObjectEntryNode {
  key: string;
  keySpan: Span;
  value: ExprNode;
  span: Span;
}

export interface OptionsBagNode {
  entries: ObjectEntryNode[];
  span: Span;
}

// ---------------------------------------------------------------------------
// Document AST
// ---------------------------------------------------------------------------

export type Tier = "component" | "build";
export type Plane = "xy" | "xz" | "zy";
export type SignedAxis = "x" | "-x" | "y" | "-y" | "z" | "-z";
export type OverlapPolicy = "error" | "replace" | "keep";
export type OverlapMode = "bounding-box" | "non-air";

/** Which item of its value a name stands for, as in `[wide, deep] = size`. */
export interface ItemOf {
  index: number;
  count: number;
}

export interface ParamDeclNode {
  name: string;
  nameSpan: Span;
  item?: ItemOf;
  defaultValue: ExprNode;
  options?: OptionsBagNode;
  span: Span;
}

export interface DerivedDeclNode {
  name: string;
  nameSpan: Span;
  item?: ItemOf;
  expr: ExprNode;
  span: Span;
}

export interface ImportDeclNode {
  alias: string;
  aliasSpan: Span;
  path: string;
  pathSpan: Span;
  span: Span;
}

export interface LegendEntryNode {
  symbol: string;
  symbolSpan: Span;
  /** The block, or the source of `expr` when the entry is computed. */
  blockId: string;
  /** Set for `X = {expr}`, which is read where the symbol is used. */
  expr?: ExprNode;
  blockIdSpan: Span;
  span: Span;
}

export interface RawCellToken {
  raw: string;
  notes: number[];
  span: Span;
}

export interface RawGridRow {
  cells: RawCellToken[];
  line: number;
  span: Span;
}

/** What `as "..."` calls something, for people to read. */
export interface LabelNode {
  text: string;
  span: Span;
}

export interface SliceNode extends Placed {
  kind: "slice";
  /** What an insert places it by. One that is placed where it is written has none. */
  name?: string;
  nameSpan?: Span;
  label?: LabelNode;
  options?: OptionsBagNode;
  /** Blank-line-separated layers stacked along the plane's implicit orthogonal axis. */
  layers: RawGridRow[][];
  /** Labels between the layers. Each is for the layers from `from` on, up to the next label. */
  layerLabels?: Array<LabelNode & { from: number }>;
  span: Span;
}

/** A branch of an `if`: what is in it is placed if its condition holds, and that of no branch before it does. */
export interface BranchNode {
  kind: "if" | "else-if" | "else";
  /** An `else` has none. */
  condition?: ExprNode;
  /** The branches before it in the same `if`. */
  before: BranchNode[];
  /** The branch that the `if` itself is in. */
  within?: BranchNode;
  headerSpan: Span;
  /** From its header to the last line in it. */
  span: Span;
}

/** What an `insert`, `slice` or `shape` has as part of a build or a subcomponent. */
interface Placed {
  /** The innermost branch that it is in. */
  when?: BranchNode;
}

export interface InsertNode extends Placed {
  kind: "insert";
  /** String literal ("ab", "smooth_stone") or variable expression (clock, floor-block). */
  target: ExprNode;
  label?: LabelNode;
  options?: OptionsBagNode;
  span: Span;
}

/** `draw` adds an outline to a shape, and `punch` cuts one out of it. */
export interface ShapeStepNode {
  kind: "draw" | "punch";
  /** The name of another shape, or the points of a polygon. */
  target: ExprNode;
  /** The word `polygon`, if `target` is its points. */
  polygonSpan?: Span;
  options?: OptionsBagNode;
  span: Span;
}

export interface ShapeNode extends Placed {
  kind: "shape";
  name?: string;
  nameSpan?: Span;
  label?: LabelNode;
  options?: OptionsBagNode;
  params?: ParamDeclNode[];
  derived?: DerivedDeclNode[];
  steps: ShapeStepNode[];
  span: Span;
}

export type ComposeItemNode = InsertNode | SliceNode | ShapeNode;

/** What is placed in a build or a subcomponent, in the order it was written, also what is in a branch. */
export interface ComposeBody {
  items: ComposeItemNode[];
  branches?: BranchNode[];
}

/** The `if` that a branch belongs to, or in which its own `if` is, as a whole that is right in `within`. */
export function chainIn(
  { branches = [] }: ComposeBody,
  branch: BranchNode,
  within?: BranchNode,
): BranchNode[] {
  let one = branch;
  while (one.within && one.within !== within) one = one.within;
  const first = one.before[0] ?? one;
  return branches.filter((other) => (other.before[0] ?? other) === first);
}

export interface SubcomponentNode extends ComposeBody {
  kind: "subcomponent";
  name: string;
  nameSpan: Span;
  options?: OptionsBagNode;
  params?: ParamDeclNode[];
  derived?: DerivedDeclNode[];
  legend?: LegendEntryNode[];
  slices?: SliceNode[];
  span: Span;
}

export interface BuildNode extends ComposeBody {
  kind: "build";
  options?: OptionsBagNode;
  span: Span;
}

export interface NoteDeclNode {
  number: number;
  contentsExpr?: ExprNode;
  text: string;
  span: Span;
}

const BLOCKS = { draw: ["block", "fill", "border"], punch: ["border"] };

/**
 * Does it have blocks, or is it only an outline for other shapes to draw? It can also get them from one of `shapes`
 * that it draws. Those of an import are only known once it is composed.
 */
export function hasBlocks(shape: ShapeNode, shapes: ShapeNode[], without = new Set<ShapeNode>()) {
  // Each is looked at once, as many can draw the same one.
  if (without.has(shape)) return false;
  without.add(shape);
  return shape.steps.some(({ kind, options, target }): boolean => {
    if (options?.entries.some(({ key }) => BLOCKS[kind].includes(key))) return true;
    if (kind === "punch" || target.kind !== "string") return false;
    const drawn = shapes.find(({ name }) => name === target.value);
    return drawn !== undefined && hasBlocks(drawn, shapes, without);
  });
}

/** What to say if it has blocks. An outline lies the way of the shape that draws it. */
export const needsPlane = ({ name, span }: ShapeNode) =>
  `Line ${span.line}: a shape needs a plane, such as shape${name ? ` "${name}"` : ""} { plane: xz } to lie flat (or xy or zy to stand up).`;

export interface DocumentPart {
  name: string;
  kind: "subcomponent" | "slice" | "shape";
  params: string[];
  /** Is it a shape without blocks, which only another shape can use? */
  outline?: boolean;
}

/** The parts of a document that others can name: its subcomponents, and its named slices and shapes. */
export const partsOf = (doc: DocumentNode): DocumentPart[] => [
  ...doc.subcomponents.map(({ name, params = [] }) => ({
    name,
    kind: "subcomponent" as const,
    params: params.map((p) => p.name),
  })),
  ...doc.slices.flatMap(({ name }) => (name ? [{ name, kind: "slice" as const, params: [] }] : [])),
  ...doc.shapes.flatMap((shape) =>
    shape.name
      ? [
          {
            name: shape.name,
            kind: "shape" as const,
            params: (shape.params ?? []).map((p) => p.name),
            outline: !hasBlocks(shape, doc.shapes),
          },
        ]
      : [],
  ),
];

/** Everything that a document defines to be placed, in the order it was written. */
export const definedParts = (doc: DocumentNode) =>
  [...doc.slices, ...doc.shapes, ...doc.subcomponents].sort((a, b) => a.span.start - b.span.start);

/** Splits `fan.inner-loop` into the import it names and the part of that schematic. */
export function importedPart(doc: DocumentNode, target: string) {
  const dot = target.indexOf(".");
  const from = dot > 0 && doc.imports.find((i) => i.alias === target.slice(0, dot));
  return from ? { from, part: target.slice(dot + 1) } : undefined;
}

export interface DocumentNode {
  source: string;
  title?: string;
  variant?: string;
  tier?: Tier;
  tags: string[];
  attributes: Attributes;
  /** Free text about the schematic: see description.ts. */
  description?: string;
  imports: ImportDeclNode[];
  params: ParamDeclNode[];
  derived: DerivedDeclNode[];
  legend: LegendEntryNode[];
  slices: SliceNode[];
  shapes: ShapeNode[];
  subcomponents: SubcomponentNode[];
  build?: BuildNode;
  notes: NoteDeclNode[];
  errors: Diagnostic[];
  warnings: Diagnostic[];
}
