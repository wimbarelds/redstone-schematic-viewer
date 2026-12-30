// What every name in a schematic refers to: for going to where it was defined, and for renaming it.
// Follows the scopes of compose: the subcomponent something is written in first, then the document.
import {
  importedPart,
  type ComposeBody,
  type DocumentNode,
  type ExprNode,
  type InsertNode,
  type OptionsBagNode,
  type ShapeNode,
  type SliceNode,
  type Span,
  type SubcomponentNode,
} from "./ast";
import { createSourceMap, findMatchingDelimiter, parseExpr } from "./expr";
import { readItem, splitQuantity } from "../minecraft/titles";
import { isReadyMade, READY_MADE } from "./outlines";
import { parseDocument } from "./parser";

export type DefinitionKind =
  | "param"
  | "derived"
  | "import"
  | "legend"
  | "slice"
  | "shape"
  | "subcomponent"
  | "note"
  | "schematic";

export interface Definition {
  kind: DefinitionKind;
  name: string;
  /** Where its name is written: in the text of `path`, if that is set. */
  start: number;
  end: number;
  /** The subcomponent or shape that it belongs to, such as `shape "tower"`. */
  within?: string;
  /** The schematic that it is in, if that is another one. */
  path?: string;
  /** What it was given, as written. */
  value: string;
}

export interface Reference {
  start: number;
  end: number;
  definition: Definition;
  /** Is this the place that defines it? */
  declares: boolean;
}

/**
 * A name that is not defined in any schematic: a word that can be a block or an item, or a name that is part
 * of the language.
 */
export interface Mention {
  start: number;
  end: number;
  kind: "word" | "item" | "function" | "option" | "value" | "shape" | "shape-param";
  name: string;
  /** What an option is for, or which option a value is given to. */
  of?: string;
}

type Declares = Pick<SubcomponentNode, "params" | "derived" | "legend">;
type Resolve = (path: string) => DocumentNode | undefined;

/** The names that can be seen from one place. */
interface Scope {
  vars: Map<string, Definition>;
  legend: Map<string, Definition>;
  parts: Map<string, Definition>;
  /** The names that `params:` can give to a part, by the part. */
  given: Map<Definition, Map<string, Definition>>;
  outer?: Scope;
}

const find = (scope: Scope | undefined, kind: "vars" | "legend" | "parts", name: string) => {
  for (let at = scope; at; at = at.outer) {
    const found = at[kind].get(name);
    if (found) return found;
  }
  return undefined;
};

const newScope = (outer?: Scope): Scope => ({
  vars: new Map(),
  legend: new Map(),
  parts: new Map(),
  given: outer?.given ?? new Map(),
  outer,
});

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** Every definition in a document. `path` is set for the document of an import. */
function readScopes(doc: DocumentNode, path?: string) {
  const { source } = doc;
  const all: Definition[] = [];
  const locate = (name: string, { start, end }: Span) => {
    const at = source.slice(start, end).indexOf(name);
    return at < 0 ? start : start + at;
  };
  const define = (
    into: Map<string, Definition>,
    kind: DefinitionKind,
    name: string,
    nameSpan: Span,
    value: string,
    within?: string,
  ) => {
    const start = locate(name, nameSpan);
    const definition = { kind, name, start, end: start + name.length, within, path, value };
    all.push(definition);
    // A second one of the same name is an error, and the first keeps its uses.
    if (!into.has(name)) into.set(name, definition);
    return definition;
  };
  const after = (nameSpan: Span, span: Span) =>
    oneLine(source.slice(nameSpan.end, span.end)).replace(/^=\s*/, "");
  const defineSlice = (scope: Scope, slice: SliceNode, within?: string) => {
    if (!slice.name || !slice.nameSpan) return;
    const options = slice.options
      ? source.slice(slice.options.span.start, slice.options.span.end)
      : "";
    define(scope.parts, "slice", slice.name, slice.nameSpan, oneLine(options), within);
  };
  const declare = (
    scope: Scope,
    { params = [], derived = [], legend = [] }: Declares,
    within?: string,
  ) => {
    const given = new Map<string, Definition>();
    /** What is after the names of a line, which can be several in brackets. */
    const valueOf = ({ span }: { span: Span }, { span: { start } }: ExprNode) =>
      oneLine(source.slice(start, span.end));
    for (const p of params)
      given.set(
        p.name,
        define(scope.vars, "param", p.name, p.nameSpan, valueOf(p, p.defaultValue), within),
      );
    for (const d of derived)
      define(scope.vars, "derived", d.name, d.nameSpan, valueOf(d, d.expr), within);
    for (const l of legend)
      define(scope.legend, "legend", l.symbol, l.symbolSpan, after(l.symbolSpan, l.span), within);
    return given;
  };

  const root = newScope();
  for (const i of doc.imports)
    define(root.vars, "import", i.alias, i.aliasSpan, after(i.aliasSpan, i.span));
  const params = declare(root, doc);
  for (const slice of doc.slices) defineSlice(root, slice);
  const subs = new Map<SubcomponentNode, Scope>();
  const shapes = new Map<ShapeNode, Scope>();
  for (const sub of doc.subcomponents) {
    const names = (sub.params ?? []).map((p) => p.name).join(", ");
    const definition = define(root.parts, "subcomponent", sub.name, sub.nameSpan, names);
    const scope = newScope(root);
    const within = `subcomponent "${sub.name}"`;
    subs.set(sub, scope);
    root.given.set(definition, declare(scope, sub, within));
    for (const slice of sub.slices ?? []) defineSlice(scope, slice, within);
  }
  for (const shape of doc.shapes) {
    const scope = newScope(root);
    shapes.set(shape, scope);
    if (!shape.name || !shape.nameSpan) continue;
    const names = (shape.params ?? []).map((p) => p.name).join(", ");
    const definition = define(root.parts, "shape", shape.name, shape.nameSpan, names);
    root.given.set(definition, declare(scope, shape, `shape "${shape.name}"`));
  }
  const notes = new Map<string, Definition>();
  for (const note of doc.notes) {
    const written = source.slice(note.span.start).match(/^\d+/)?.[0];
    if (written)
      define(
        notes,
        "note",
        written,
        { ...note.span, end: note.span.start + written.length },
        note.text,
      );
  }
  return { all, root, subs, shapes, params, notes };
}

/** The part of a slice cell before its state, for the block and for what shares the cell with it. */
function symbolsOf(raw: string) {
  const found: Array<{ symbol: string; at: number }> = [];
  let at = 0;
  let depth = 0;
  for (let i = 0; i <= raw.length; i++) {
    const ch = raw[i];
    if (ch === "{" || ch === "[") depth++;
    else if (ch === "}" || ch === "]") depth--;
    if (i < raw.length && (ch !== "+" || depth > 0)) continue;
    const symbol = raw.slice(at, i).match(/^[^:[]*/)![0];
    if (symbol && !symbol.includes("{")) found.push({ symbol, at });
    at = i + 1;
  }
  return found;
}

/** Options that take one of a few fixed words, which are not names of anything. */
const FIXED = new Set([
  "plane",
  "stack",
  "flip",
  "overlap",
  "overlap-mode",
  "repeat-overlap",
  "diagonals",
]);
/** Those, and options that can be computed as well. */
const WORDED = new Set([...FIXED, "rotate", "locked"]);

/** Every name in the text that has a definition, in order. */
export const findReferences = (doc: DocumentNode, resolve?: Resolve): Reference[] =>
  readNames(doc, resolve).references;

/** Every name in the text, with or without a definition, in order. */
export function readNames(
  doc: DocumentNode,
  resolve: Resolve = () => undefined,
): { references: Reference[]; mentions: Mention[] } {
  const { source } = doc;
  const { all, root, subs, shapes, notes } = readScopes(doc);
  const found = new Map<number, Reference>();
  const mentioned = new Map<number, Mention>();
  const mention = (kind: Mention["kind"], name: string, { start, end }: Span, of?: string) => {
    const at = source.slice(start, end).lastIndexOf(name);
    if (!name || at < 0) return;
    mentioned.set(start + at, { start: start + at, end: start + at + name.length, kind, name, of });
  };
  /** Mentions the block or item of a text such as `observer:s` or `redstone:5`. */
  const mentionWord = (text: string, span: Span, kind: "word" | "item" = "word") =>
    mention(kind, text.replace(/^minecraft:/, "").match(/^[a-z0-9_]*/)![0], span);
  const add = (start: number, length: number, definition?: Definition, declares = false) => {
    if (definition && !found.has(start))
      found.set(start, { start, end: start + length, definition, declares });
  };
  const addIn = (name: string, { start, end }: Span, definition?: Definition) => {
    const at = source.slice(start, end).lastIndexOf(name);
    if (at >= 0) add(start + at, name.length, definition);
  };
  for (const definition of all)
    add(definition.start, definition.end - definition.start, definition, true);

  // Made once for each schematic, as definitions are the same only if they are the same object.
  const others = new Map<string, ReturnType<typeof readScopes> & { itself: Definition }>();
  const other = (path: string) => {
    const known = others.get(path);
    if (known) return known;
    const itsDoc = resolve(path);
    if (!itsDoc) return undefined;
    const itself: Definition = {
      kind: "schematic",
      name: itsDoc.title ?? path,
      start: 0,
      end: 0,
      path,
      value: itsDoc.variant ?? "",
    };
    const scopes = { ...readScopes(itsDoc, path), itself };
    others.set(path, scopes);
    return scopes;
  };

  let inShape = false;
  /** What a shape can draw. Other things can have the same name, but those are not shapes. */
  const shapeNamed = (name: string) => {
    const part = root.parts.get(name);
    return part?.kind === "shape" ? part : undefined;
  };
  /** Marks what an insert or a shape names, and returns the names that it can be given. */
  const target = (name: string, span: Span, scope: Scope): Map<string, Definition> | undefined => {
    const part = inShape ? shapeNamed(name) : find(scope, "parts", name);
    const isImport = root.vars.get(name)?.kind === "import";
    if (isReadyMade(name) && !part && (inShape || !isImport)) {
      mention("shape", name, span);
      return undefined;
    }
    if (part) {
      addIn(name, span, part);
      // A slice declares nothing: it can be given what it can see.
      return part.kind === "slice" ? (part.within ? scope : root).vars : root.given.get(part);
    }
    const imported = importedPart(doc, name);
    if (imported) {
      const its = other(imported.from.path);
      const itsPart = its?.root.parts.get(imported.part);
      const at = source.slice(span.start, span.end).indexOf(name);
      if (at < 0) return undefined;
      const { alias } = imported.from;
      add(span.start + at, alias.length, root.vars.get(alias));
      add(span.start + at + alias.length + 1, imported.part.length, itsPart);
      return itsPart?.kind === "slice" ? its?.root.vars : itsPart && its?.root.given.get(itsPart);
    }
    const alias = root.vars.get(name);
    if (alias?.kind === "import") {
      addIn(name, span, alias);
      return other(doc.imports.find((i) => i.alias === name)!.path)?.params;
    }
    const its = other(name);
    if (its) addIn(name, span, its.itself);
    else mentionWord(name, span);
    return its?.params;
  };

  const variable = (name: string, span: Span, scope?: Scope) => {
    const definition = find(scope, "vars", name) ?? find(scope, "legend", name);
    if (definition) addIn(name, span, definition);
    else mention("word", name, span);
  };

  let words: "word" | "item" = "word";
  const walk = (node: ExprNode, scope: Scope): void => {
    switch (node.kind) {
      case "ident":
        return variable(node.name, node.span, scope);
      case "cell":
        return node.blocks.forEach(({ name, nameSpan }) => variable(name, nameSpan, scope));
      case "scoped-ident":
        if (node.scope === "inner") {
          const own = scope.vars.get(node.name);
          addIn(node.name, node.span, own);
        } else if (node.scope === "outer") variable(node.name, node.span, scope.outer);
        else mention("word", node.name, node.span);
        return;
      case "string": {
        // The name of a part, on its way to an insert.
        const quote = source[node.span.start]!;
        if (!`"'`.includes(quote) || words === "item") {
          const [name] = splitQuantity(
            source.slice(node.span.start, node.span.end).replace(/^\w*(["'`])(.*)\1$/, "$2"),
          );
          if (typeof readItem(name) !== "string") return mention("item", name, node.span);
        }
        const part = find(scope, "parts", node.value);
        return part
          ? addIn(node.value, node.span, part)
          : mentionWord(node.value, node.span, words);
      }
      case "unary":
        return walk(node.operand, scope);
      case "binary":
        walk(node.left, scope);
        return walk(node.right, scope);
      case "pipe":
        walk(node.left, scope);
        return node.right.kind === "ident"
          ? mention("function", node.right.name, node.right.span)
          : walk(node.right, scope);
      case "conditional":
        walk(node.condition, scope);
        walk(node.whenTrue, scope);
        return walk(node.whenFalse, scope);
      case "call":
        mention("function", node.callee, node.calleeSpan);
        return node.args.forEach((arg) => walk(arg, scope));
      case "array":
        return node.elements.forEach((item) => walk(item, scope));
      case "index":
        walk(node.list, scope);
        return walk(node.index, scope);
      case "object":
        return node.entries.forEach((entry) => walk(entry.value, scope));
    }
  };
  const walkOptions = (
    options: OptionsBagNode | undefined,
    scope: Scope,
    of: "insert" | "slice" | "container" | "param" | "draw" | "punch",
  ) => {
    for (const { key, keySpan, value } of options?.entries ?? []) {
      mention("option", key, keySpan, of);
      const parts = value.kind === "array" ? value.elements : [value];
      for (const part of parts) {
        const written = source
          .slice(part.span.start, part.span.end)
          .replace(/^(["'])(.*)\1$/, "$2");
        if (WORDED.has(key)) mention("value", written, part.span, key);
      }
      if (!FIXED.has(key)) walk(value, scope);
    }
  };

  /** Every part that an insert can turn out to place, by what its target is made of. */
  const targets = (node: ExprNode, scope: Scope): Array<Map<string, Definition> | undefined> => {
    if (node.kind === "string") return [target(node.value, node.span, scope)];
    if (node.kind === "conditional") {
      walk(node.condition, scope);
      return [...targets(node.whenTrue, scope), ...targets(node.whenFalse, scope)];
    }
    if (node.kind === "ident") {
      const named = find(scope, "vars", node.name);
      if (named?.kind === "import") return [target(node.name, node.span, scope)];
    }
    walk(node, scope);
    return [];
  };

  const walkGiven = (
    { target: name, options }: Pick<InsertNode, "target" | "options">,
    scope: Scope,
    of: "insert" | "draw" | "punch",
  ) => {
    const places = targets(name, scope);
    walkOptions(options, scope, of);
    for (const entry of options?.entries ?? []) {
      if (entry.key !== "params" || entry.value.kind !== "object") continue;
      for (const { key, keySpan } of entry.value.entries) {
        const definition = places.find((names) => names?.has(key))?.get(key);
        addIn(key, keySpan, definition);
        const known: string[] =
          name.kind === "string" &&
          isReadyMade(name.value) &&
          !(of === "insert" ? find(scope, "parts", name.value) : shapeNamed(name.value))
            ? READY_MADE[name.value]!.params
            : [];
        if (!definition && known.includes(key)) mention("shape-param", key, keySpan);
      }
    }
  };
  const walkShape = (shape: ShapeNode, scope: Scope) => {
    walkOptions(shape.options, scope, "slice");
    walkDeclarations(shape, scope);
    inShape = true;
    for (const step of shape.steps) {
      if (step.polygonSpan) {
        mention("shape", "polygon", step.polygonSpan);
        walk(step.target, scope);
        walkOptions(step.options, scope, step.kind);
      } else walkGiven(step, scope, step.kind);
    }
    inShape = false;
  };
  /** The names in a shape without a name, which can be given nothing. */
  const inlineScope = (shape: ShapeNode, outer: Scope) => {
    const scope = newScope(outer);
    for (const d of shape.derived ?? []) {
      const { start, end } = d.nameSpan;
      const value = oneLine(source.slice(d.expr.span.start, d.expr.span.end));
      const definition: Definition = {
        kind: "derived",
        name: d.name,
        start,
        end,
        within: "an inline shape",
        value,
      };
      scope.vars.set(d.name, definition);
      add(start, end - start, definition, true);
    }
    return scope;
  };

  /** Which scopes use a note, as a note sees the names of where it is used. */
  const noteScopes = new Map<string, Scope[]>();
  const sourceMap = createSourceMap(source);
  const walkSlice = (slice: SliceNode, scope: Scope) => {
    walkOptions(slice.options, scope, "slice");
    for (const { raw, span } of slice.layers.flat().flatMap((row) => row.cells)) {
      if (raw === ".") continue;
      const start = source.indexOf(raw, span.start);
      if (start < 0 || start >= span.end) continue;
      for (const { symbol, at } of symbolsOf(raw))
        add(start + at, symbol.length, find(scope, "legend", symbol));
      for (let open = raw.indexOf("{"); open >= 0; open = raw.indexOf("{", open + 1)) {
        const close = findMatchingDelimiter(source, start + open, start + raw.length);
        if (close < 0) break;
        const { node } = parseExpr(source, start + open + 1, close, sourceMap);
        if (node) walk(node, scope);
      }
      const after = start + raw.length;
      for (const match of source.slice(after, span.end).matchAll(/(?<=\s)\d+(?!\S)/g)) {
        add(after + match.index, match[0].length, notes.get(match[0]));
        noteScopes.set(match[0], [...(noteScopes.get(match[0]) ?? []), scope]);
      }
    }
  };
  const walkItems = ({ items, branches = [] }: ComposeBody, scope: Scope) => {
    for (const { condition } of branches) if (condition) walk(condition, scope);
    for (const item of items)
      if (item.kind === "slice") walkSlice(item, scope);
      else if (item.kind === "shape") walkShape(item, inlineScope(item, scope));
      else walkGiven(item, scope, "insert");
  };
  const walkDeclarations = ({ params = [], derived = [], legend = [] }: Declares, scope: Scope) => {
    // Names in brackets share their value and options.
    const isFirst = ({ item }: { item?: { index: number } }) => !item?.index;
    for (const p of params.filter(isFirst)) {
      walk(p.defaultValue, scope);
      walkOptions(p.options, scope, "param");
    }
    for (const d of derived.filter(isFirst)) walk(d.expr, scope);
    for (const l of legend)
      if (l.expr) walk(l.expr, scope);
      else mentionWord(l.blockId, l.blockIdSpan);
  };

  for (const { path, pathSpan } of doc.imports) addIn(path, pathSpan, other(path)?.itself);
  walkDeclarations(doc, root);
  for (const slice of doc.slices) walkSlice(slice, root);
  for (const [shape, scope] of shapes)
    walkShape(shape, shape.name ? scope : inlineScope(shape, root));
  for (const [sub, scope] of subs) {
    walkOptions(sub.options, scope, "container");
    walkDeclarations(sub, scope);
    for (const slice of sub.slices ?? []) walkSlice(slice, scope);
    walkItems(sub, scope);
  }
  if (doc.build) {
    walkOptions(doc.build.options, root, "container");
    walkItems(doc.build, root);
  }
  words = "item";
  for (const { number, contentsExpr } of doc.notes)
    if (contentsExpr)
      for (const scope of [...(noteScopes.get(String(number)) ?? []), root])
        walk(contentsExpr, scope);

  const inOrder = (a: { start: number }, b: { start: number }) => a.start - b.start;
  return {
    references: [...found.values()].sort(inOrder),
    mentions: [...mentioned.values()].filter(({ start }) => !found.has(start)).sort(inOrder),
  };
}

/** The name at an offset, or right before it, as with the caret at the end of a word. */
export const referenceAt = <T extends { start: number; end: number }>(
  references: T[],
  offset: number,
): T | undefined =>
  references.find(({ start, end }) => offset >= start && offset < end) ??
  references.find(({ end }) => offset === end);

export type Rename =
  | { changes: Array<{ start: number; end: number; text: string }> }
  | { problem: string };

/** Gives something another name everywhere, unless that would change what any name refers to. */
export function renameDefinition(
  doc: DocumentNode,
  definition: Definition,
  name: string,
  isBlock: (id: string) => boolean,
  resolve?: Resolve,
): Rename {
  const before = findReferences(doc, resolve);
  const mine = before.filter((ref) => sameDefinition(ref.definition, definition));
  const changes = mine.map(({ start, end }) => ({ start, end, text: name }));
  let text = doc.source;
  for (const { start, end } of [...changes].reverse())
    text = text.slice(0, start) + name + text.slice(end);

  const grown = name.length - definition.name.length;
  const moved = (offset: number) =>
    offset + grown * mine.filter(({ start }) => start < offset).length;
  const renamed = parseDocument(text, { isBlock });
  const after = new Map(findReferences(renamed, resolve).map((ref) => [ref.start, ref]));
  const own = after.get(moved(definition.start));
  if (!own?.declares || own.definition.name !== name)
    return { problem: `"${name}" cannot be a name here.` };
  const same = before.every((ref) => {
    const now = after.get(moved(ref.start));
    if (!now) return false;
    const { path, start } = ref.definition;
    return now.definition.path === path && now.definition.start === (path ? start : moved(start));
  });
  if (!same || after.size !== before.length || renamed.errors.length > doc.errors.length)
    return { problem: `"${name}" already means something else here.` };
  return { changes };
}

export const sameDefinition = (a: Definition, b: Definition) =>
  a.kind === b.kind && a.path === b.path && a.start === b.start;
