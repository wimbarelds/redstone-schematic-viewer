/** Source span (UTF-16 offsets and 1-based line/column) for diagnostics and surgical AST edits. */
export interface Span {
  start: number;
  end: number;
  line: number;
  col: number;
}

export interface Diagnostic {
  message: string;
  span?: Span;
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

export type ExprNode =
  | { kind: "number"; value: number; span: Span }
  | { kind: "string"; value: string; span: Span }
  | { kind: "boolean"; value: boolean; span: Span }
  | { kind: "null"; span: Span }
  | { kind: "ident"; name: string; span: Span }
  | { kind: "placeholder"; span: Span }
  | { kind: "angle"; degrees: 0 | 90 | 180 | 270; raw: string; span: Span }
  | { kind: "unary"; op: UnaryOp; operand: ExprNode; span: Span }
  | { kind: "binary"; op: BinaryOp; left: ExprNode; right: ExprNode; span: Span }
  | { kind: "pipe"; left: ExprNode; right: ExprNode; span: Span }
  | { kind: "call"; callee: string; calleeSpan: Span; args: ExprNode[]; span: Span }
  | { kind: "array"; elements: ExprNode[]; span: Span }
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

export type Tier = "component" | "module" | "build";
export type Complexity = "easy" | "medium" | "hard";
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

export interface UseDeclNode {
  alias: string;
  aliasSpan: Span;
  path: string;
  pathSpan: Span;
  span: Span;
}

export interface LegendEntryNode {
  symbol: string;
  symbolSpan: Span;
  blockId: string;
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

export interface DocumentNode {
  source: string;
  title?: string;
  variant?: string;
  tier?: Tier;
  tags: string[];
  complexity?: Complexity;
  params: ParamDeclNode[];
  derived: DerivedDeclNode[];
  uses: UseDeclNode[];
  legend: LegendEntryNode[];
  slices: SliceNode[];
  subcomponents: SubcomponentNode[];
  build?: BuildNode;
  notes: NoteDeclNode[];
  errors: Diagnostic[];
  warnings: Diagnostic[];
}
