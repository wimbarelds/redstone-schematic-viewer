/** Source span (UTF-16 offsets and 1-based line/column) for diagnostics and surgical AST edits. */
import type { Attributes } from "../tags";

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

export interface ParamDeclNode {
  name: string;
  nameSpan: Span;
  defaultValue: ExprNode;
  options?: OptionsBagNode;
  span: Span;
}

export interface DerivedDeclNode {
  name: string;
  nameSpan: Span;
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

export interface SliceNode {
  kind: "slice";
  name?: string;
  nameSpan?: Span;
  options?: OptionsBagNode;
  /** Blank-line-separated layers stacked along the plane's implicit orthogonal axis. */
  layers: RawGridRow[][];
  span: Span;
}

export interface InsertNode {
  kind: "insert";
  /** String literal ("ab", "smooth_stone") or variable expression (clock, floor-block). */
  target: ExprNode;
  options?: OptionsBagNode;
  span: Span;
}

export type ComposeItemNode = InsertNode | SliceNode;

export interface SubcomponentNode {
  kind: "subcomponent";
  name: string;
  nameSpan: Span;
  options?: OptionsBagNode;
  params?: ParamDeclNode[];
  derived?: DerivedDeclNode[];
  legend?: LegendEntryNode[];
  slices?: SliceNode[];
  items: ComposeItemNode[];
  span: Span;
}

export interface BuildNode {
  kind: "build";
  options?: OptionsBagNode;
  items: ComposeItemNode[];
  span: Span;
}

export interface NoteDeclNode {
  number: number;
  inventoryExpr?: ExprNode;
  text: string;
  span: Span;
}

/** The parts of a document that an `insert` can name: its subcomponents and named slices. */
export const partsOf = (doc: DocumentNode) => [
  ...doc.subcomponents.map(({ name, params }) => ({
    name,
    kind: "subcomponent",
    params: (params ?? []).map((p) => p.name),
  })),
  ...doc.slices.flatMap(({ name }) => (name ? [{ name, kind: "slice", params: [] }] : [])),
];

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
  imports: ImportDeclNode[];
  params: ParamDeclNode[];
  derived: DerivedDeclNode[];
  legend: LegendEntryNode[];
  slices: SliceNode[];
  subcomponents: SubcomponentNode[];
  build?: BuildNode;
  notes: NoteDeclNode[];
  errors: Diagnostic[];
  warnings: Diagnostic[];
}
