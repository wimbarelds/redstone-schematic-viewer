// Semantic syntax tokenizer for v2 text schematics.
// Emits sorted, non-overlapping [from, to, cls] typed arrays matching the canvas editor contract.
import { ATTRIBUTES } from "./tags";
import { BLOCK_ALIASES } from "./parser";
import type { DocumentNode } from "./ast";
import { isQuoteMark, cellEnd } from "./expr";

export const TOKEN_CLASSES = [
  "comment",
  "title",
  "keyword",
  "property",
  "string",
  "number",
  "operator",
  "symbol",
  "unknown",
  "state",
  "function",
  "variable",
  "block",
  "air",
  "punct",
] as const;

export type TokenClass = (typeof TOKEN_CLASSES)[number];

export const NO_CLASS = 255;

export const CLASS_ID: Record<TokenClass, number> = Object.fromEntries(
  TOKEN_CLASSES.map((name, idx) => [name, idx]),
) as Record<TokenClass, number>;

export const PALETTE: Record<TokenClass, string> = {
  comment: "#7d8590",
  title: "#79c0ff",
  keyword: "#c792ea",
  property: "#82aaff",
  string: "#c3e88d",
  number: "#f78c6c",
  operator: "#89ddff",
  symbol: "#ffcb6b",
  unknown: "#ff6b6b",
  state: "#80cbc4",
  function: "#82aaff",
  variable: "#f07178",
  block: "#9ccc65",
  air: "#555b66",
  punct: "#8990a0",
};

export const DEFAULT_TEXT_COLOR = "#e8e8e8";

export interface HighlightTokens {
  from: Uint32Array;
  to: Uint32Array;
  cls: Uint8Array;
}

export interface TokenizeOptions {
  doc?: DocumentNode;
  isBlock?: (id: string) => boolean;
}

const BUILTIN_FNS = new Set([
  "round",
  "floor",
  "ceil",
  "abs",
  "min",
  "max",
  "clamp",
  "odd",
  "even",
  "mod",
  "pow",
  "sqrt",
  "if",
  "stack",
  "add",
  "pad",
  "polygon",
]);

const BUILTIN_VARS = new Set([
  "size-x",
  "size-y",
  "size-z",
  "repeat-index",
  "repeat-index-x",
  "repeat-index-y",
  "repeat-index-z",
]);

const HEADER_KEYWORDS = new Set(["tier", "variant", ...ATTRIBUTES, "tags"]);
const SECTION_KEYWORDS = new Set([
  "description",
  "imports",
  "params",
  "derived",
  "legend",
  "notes",
]);

const isWs = (ch: string) => ch === " " || ch === "\t" || ch === "\r";
const isDigit = (ch: string) => ch >= "0" && ch <= "9";
const isIdentStart = (ch: string) =>
  (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_";
const isIdentChar = (ch: string) => isIdentStart(ch) || isDigit(ch) || ch === "-";

type SectionKind =
  | "top"
  | "description"
  | "imports"
  | "params"
  | "derived"
  | "legend"
  | "slice"
  | "shape"
  | "subcomponent"
  | "build"
  | "notes";

/**
 * Tokenizes a v2 schematic into sorted, non-overlapping `[from, to, cls]` ranges.
 * Resilient to half-typed syntax so colors never blink out while editing.
 */
export function tokenizeSchematic(source: string, opts: TokenizeOptions = {}): HighlightTokens {
  const fromArr: number[] = [];
  const toArr: number[] = [];
  const clsArr: number[] = [];

  const push = (start: number, end: number, cls: TokenClass) => {
    if (end <= start) return;
    if (fromArr.length > 0 && start < toArr[toArr.length - 1]!) return;
    fromArr.push(start);
    toArr.push(end);
    clsArr.push(CLASS_ID[cls]);
  };

  // Semantic lookup sets (from parsed AST when available, plus quick legend/var scan as fallback)
  const legendSymbols = new Set<string>();
  const varNames = new Set<string>(BUILTIN_VARS);
  if (opts.doc) {
    for (const l of opts.doc.legend) legendSymbols.add(l.symbol);
    for (const p of opts.doc.params) varNames.add(p.name);
    for (const d of opts.doc.derived) varNames.add(d.name);
    for (const imp of opts.doc.imports) varNames.add(imp.alias);
    for (const sub of opts.doc.subcomponents)
      for (const l of sub.legend ?? []) legendSymbols.add(l.symbol);
    const inline = [opts.doc.build, ...opts.doc.subcomponents].flatMap((of) =>
      (of?.items ?? []).filter((item) => item.kind === "shape"),
    );
    for (const { params, derived } of [...opts.doc.subcomponents, ...opts.doc.shapes, ...inline]) {
      for (const p of params ?? []) varNames.add(p.name);
      for (const d of derived ?? []) varNames.add(d.name);
    }
  }
  const known = opts.isBlock;
  // Aliases such as redstone_dust are blocks too.
  const isBlock = known && ((id: string) => known(BLOCK_ALIASES[id] ?? id));

  /** Finds the `#` starting an inline comment outside of quoted strings. */
  const findCommentStart = (line: string): number => {
    let quote: string | null = null;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]!;
      if (quote) {
        if (ch === "\\" && i + 1 < line.length) i++;
        else if (ch === quote) quote = null;
      } else if (isQuoteMark(ch)) {
        quote = ch;
      } else if (ch === "#") {
        return i;
      }
    }
    return -1;
  };

  /** Tokenizes an expression or `{ key: value, ... }` fragment within `source[start..end]`. */
  const tokenizeExpr = (start: number, end: number, expectObjectKeys = false) => {
    let i = start;
    // Track brace depth so keys inside `{ ... }` highlight as `property`.
    let braceDepth = expectObjectKeys ? 1 : 0;
    const open: string[] = expectObjectKeys ? ["{"] : [];
    let before = expectObjectKeys ? "{" : "";
    const isKeyNext = () => (before === "{" || before === ",") && (open.at(-1) ?? "{") === "{";

    while (i < end) {
      const ch = source[i]!;
      if (isWs(ch) || ch === "\n") {
        i++;
        continue;
      }
      if (ch === "#") {
        push(i, end, "comment");
        return;
      }
      const isKey = isKeyNext();
      if (ch !== "-") before = ch;
      if ("([{".includes(ch)) open.push(ch);
      else if (")]}".includes(ch)) open.pop();
      const tag = source.slice(i, end).match(/^(id|item)(?=`)/)?.[0];
      if (tag) {
        push(i, i + tag.length, "function");
        i += tag.length;
        continue;
      }
      if (isQuoteMark(ch)) {
        const quote = ch;
        let j = i + 1;
        while (j < end && source[j] !== quote) {
          if (source[j] === "\\" && j + 1 < end) j += 2;
          else j++;
        }
        if (j < end && source[j] === quote) j++;
        push(i, j, "string");
        i = j;
        continue;
      }
      if (ch === "{") {
        braceDepth++;
        push(i, i + 1, "punct");
        i++;
        continue;
      }
      if (ch === "}") {
        braceDepth = Math.max(0, braceDepth - 1);
        push(i, i + 1, "punct");
        i++;
        continue;
      }
      if (ch === "[" || ch === "]" || ch === "(" || ch === ")" || ch === ",") {
        push(i, i + 1, "punct");
        i++;
        continue;
      }
      if (ch === ":") {
        push(i, i + 1, "operator");
        i++;
        continue;
      }
      // Two-char operators
      if (i + 1 < end) {
        const two = source.slice(i, i + 2);
        if (
          two === ">>" ||
          two === "==" ||
          two === "!=" ||
          two === "<=" ||
          two === ">=" ||
          two === "&&" ||
          two === "||"
        ) {
          push(i, i + 2, "operator");
          i += 2;
          continue;
        }
      }
      // Signed axis key inside `{ -z: 5 }` or negative number `-3`
      if (ch === "-" && i + 1 < end) {
        if (braceDepth > 0 && isIdentStart(source[i + 1]!)) {
          let j = i + 1;
          while (j < end && isIdentChar(source[j]!)) j++;
          let k = j;
          while (k < end && isWs(source[k]!)) k++;
          if (k < end && source[k] === ":") {
            push(i, j, "property");
            i = j;
            continue;
          }
        }
        if (isDigit(source[i + 1]!)) {
          let j = i + 1;
          while (j < end && (isDigit(source[j]!) || source[j] === ".")) j++;
          push(i, j, "number");
          i = j;
          continue;
        }
      }
      // Single-char operators
      if (
        ch === "+" ||
        ch === "-" ||
        ch === "*" ||
        ch === "/" ||
        ch === "%" ||
        ch === "<" ||
        ch === ">" ||
        ch === "!" ||
        ch === "=" ||
        ch === "?"
      ) {
        push(i, i + 1, "operator");
        i++;
        continue;
      }
      // Numbers & angles (90cw, 90ccw)
      if (isDigit(ch)) {
        let j = i + 1;
        while (j < end && (isDigit(source[j]!) || source[j] === ".")) j++;
        if (
          source.slice(j, j + 3).toLowerCase() === "ccw" &&
          (j + 3 >= end || !isIdentChar(source[j + 3]!))
        ) {
          j += 3;
        } else if (
          source.slice(j, j + 2).toLowerCase() === "cw" &&
          (j + 2 >= end || !isIdentChar(source[j + 2]!))
        ) {
          j += 2;
        }
        push(i, j, "number");
        i = j;
        continue;
      }
      // Identifiers, keywords, scope qualifiers, object keys, function calls, variables, global block IDs
      if (isIdentStart(ch)) {
        let j = i + 1;
        while (j < end && isIdentChar(source[j]!)) j++;
        const word = source.slice(i, j);
        if (word === "as" && /^\s*["']/.test(source.slice(j, end))) {
          push(i, j, "keyword");
          i = j;
          continue;
        }
        const blockEnd = isKey ? undefined : cellEnd(source, i, end);
        if (blockEnd !== undefined) {
          tokenizeCellSpec(i, blockEnd);
          i = blockEnd;
          continue;
        }
        // Optional `inner.name`, `outer.name`, `global.block_id` scope qualifier
        if (
          (word === "inner" || word === "outer" || word === "global") &&
          j < end &&
          source[j] === "." &&
          j + 1 < end &&
          isIdentStart(source[j + 1]!)
        ) {
          let mEnd = j + 1;
          while (mEnd < end && isIdentChar(source[mEnd]!)) mEnd++;
          const member = source.slice(j + 1, mEnd);
          push(i, j, "keyword");
          push(j, j + 1, "punct");
          const memberCls: TokenClass =
            word === "global"
              ? !isBlock || isBlock(member)
                ? "block"
                : "unknown"
              : varNames.has(member)
                ? "variable"
                : "unknown";
          push(j + 1, mEnd, memberCls);
          i = mEnd;
          continue;
        }
        let k = j;
        while (k < end && isWs(source[k]!)) k++;
        if (braceDepth > 0 && k < end && source[k] === ":") {
          push(i, j, "property");
        } else if (word === "_") {
          push(i, j, "variable");
        } else if (word === "true" || word === "false" || word === "null") {
          push(i, j, "keyword");
        } else if (BUILTIN_FNS.has(word) || (k < end && source[k] === "(")) {
          push(i, j, "function");
        } else if (varNames.has(word)) {
          push(i, j, "variable");
        } else if (legendSymbols.has(word)) {
          push(i, j, "symbol");
        } else if (isBlock?.(word)) {
          push(i, j, "block");
        } else {
          // Bare enum values inside options (e.g. `xy`, `error`, `bounding-box`, `x`, `z`)
          push(i, j, "string");
        }
        i = j;
        continue;
      }
      i++;
    }
  };

  /** Tokenizes a single cell inside a pipe-delimited slice row. */
  const tokenizePipeCell = (cellStart: number, cellEnd: number) => {
    let s = cellStart;
    let e = cellEnd;
    while (s < e && isWs(source[s]!)) s++;
    while (e > s && isWs(source[e - 1]!)) e--;
    if (s >= e) return;

    // Split whitespace-separated tokens inside the cell: main block token + optional note numbers.
    const parts: Array<{ start: number; end: number }> = [];
    let p = s;
    while (p < e) {
      while (p < e && isWs(source[p]!)) p++;
      if (p >= e) break;
      const tStart = p;
      let brace = 0;
      let bracket = 0;
      while (p < e) {
        const ch = source[p]!;
        if (ch === "{") brace++;
        else if (ch === "}") brace = Math.max(0, brace - 1);
        else if (ch === "[") bracket++;
        else if (ch === "]") bracket = Math.max(0, bracket - 1);
        else if (isWs(ch) && brace === 0 && bracket === 0) break;
        p++;
      }
      parts.push({ start: tStart, end: p });
    }
    if (parts.length === 0) return;

    const main = parts[0]!;
    const raw = source.slice(main.start, main.end);
    if (raw === ".") {
      push(main.start, main.end, "air");
    } else {
      tokenizeCellSpec(main.start, main.end);
    }

    // Trailing note numbers
    for (let idx = 1; idx < parts.length; idx++) {
      const part = parts[idx]!;
      const txt = source.slice(part.start, part.end);
      push(part.start, part.end, /^\d+$/.test(txt) ? "number" : "unknown");
    }
  };

  /** Tokenizes `Sym:dir[k=v]+Rider:dir` with optional `{expr}` interpolations. */
  const tokenizeCellSpec = (start: number, end: number) => {
    // Handle `+` rider split cleanly
    let segStart = start;
    let i = start;
    let brace = 0;
    let bracket = 0;
    while (i <= end) {
      const atEnd = i === end;
      const ch = atEnd ? "" : source[i]!;
      if (!atEnd) {
        if (ch === "{") brace++;
        else if (ch === "}") brace = Math.max(0, brace - 1);
        else if (ch === "[") bracket++;
        else if (ch === "]") bracket = Math.max(0, bracket - 1);
      }
      if (atEnd || (ch === "+" && brace === 0 && bracket === 0)) {
        tokenizeSingleBlockPart(segStart, i);
        if (!atEnd) {
          push(i, i + 1, "operator");
          segStart = i + 1;
        }
      }
      i++;
    }
  };

  const tokenizeSingleBlockPart = (start: number, end: number) => {
    if (start >= end) return;
    // Find optional `[...]` raw blockstate suffix
    const brOpen = source.indexOf("[", start);
    const hasProps = brOpen !== -1 && brOpen < end;
    const baseEnd = hasProps ? brOpen : end;

    // Split symbol and `:state`
    const colon = source.indexOf(":", start);
    const hasState = colon !== -1 && colon < baseEnd;
    const symEnd = hasState ? colon : baseEnd;
    const sym = source.slice(start, symEnd);
    const symKnown =
      legendSymbols.has(sym) || sym.includes("{") || (isBlock ? isBlock(sym) : false);
    push(start, symEnd, symKnown ? "symbol" : "unknown");

    if (hasState) {
      // Highlight `:state` while highlighting `{expr}` interpolations inside it
      let cur = colon;
      while (cur < baseEnd) {
        const openBrace = source.indexOf("{", cur);
        if (openBrace === -1 || openBrace >= baseEnd) {
          push(cur, baseEnd, "state");
          break;
        }
        if (openBrace > cur) push(cur, openBrace, "state");
        const closeBrace = source.indexOf("}", openBrace + 1);
        const exprEnd = closeBrace !== -1 && closeBrace < baseEnd ? closeBrace : baseEnd;
        push(openBrace, openBrace + 1, "punct");
        tokenizeExpr(openBrace + 1, exprEnd);
        if (closeBrace !== -1 && closeBrace < baseEnd) {
          push(closeBrace, closeBrace + 1, "punct");
          cur = closeBrace + 1;
        } else {
          break;
        }
      }
    }

    if (hasProps) {
      const brClose = source.lastIndexOf("]", end - 1);
      const propEnd = brClose > brOpen ? brClose : end;
      push(brOpen, brOpen + 1, "punct");
      let p = brOpen + 1;
      while (p < propEnd) {
        while (p < propEnd && (isWs(source[p]!) || source[p] === ",")) {
          if (source[p] === ",") push(p, p + 1, "punct");
          p++;
        }
        if (p >= propEnd) break;
        const eq = source.indexOf("=", p);
        const comma = source.indexOf(",", p);
        const entryEnd = comma !== -1 && comma < propEnd ? comma : propEnd;
        if (eq !== -1 && eq < entryEnd) {
          push(p, eq, "property");
          push(eq, eq + 1, "operator");
          const valStr = source.slice(eq + 1, entryEnd).trim();
          const valCls: TokenClass =
            valStr === "true" || valStr === "false"
              ? "keyword"
              : /^\d+$/.test(valStr)
                ? "number"
                : "string";
          push(eq + 1, entryEnd, valCls);
        } else {
          push(p, entryEnd, "property");
        }
        p = entryEnd;
      }
      if (brClose > brOpen) push(brClose, brClose + 1, "punct");
    }
  };

  // Walk line by line
  let section: SectionKind = "top";
  /** The sections within a section that the line is in, from the outside in, by the indentation of their header. */
  const nested: Array<{ kind: SectionKind; indent: number }> = [];
  let seenTitle = false;

  let pos = 0;
  while (pos < source.length) {
    const nl = source.indexOf("\n", pos);
    const rawLineEnd = nl === -1 ? source.length : nl;
    const lineEnd =
      rawLineEnd > pos && source.charCodeAt(rawLineEnd - 1) === 13 ? rawLineEnd - 1 : rawLineEnd;
    const line = source.slice(pos, lineEnd);

    let indent = 0;
    while (indent < line.length && line[indent] === " ") indent++;
    const trimmed = line.slice(indent);

    if (trimmed.length === 0) {
      pos = nl === -1 ? source.length : nl + 1;
      continue;
    }

    // Free text, which has no comments either.
    if (section === "description" && indent > 0) {
      pos = nl === -1 ? source.length : nl + 1;
      continue;
    }

    // Full-line comment / schematic title
    if (trimmed.startsWith("#")) {
      push(pos + indent, lineEnd, !seenTitle && indent === 0 ? "title" : "comment");
      if (indent === 0) seenTitle = true;
      pos = nl === -1 ? source.length : nl + 1;
      continue;
    }

    const commentRel = findCommentStart(line);
    const codeEnd = commentRel === -1 ? lineEnd : pos + commentRel;
    const codeText = source.slice(pos + indent, codeEnd).trimEnd();
    const codeStart = pos + indent;

    // Leave the sections that the indentation has dropped back from
    while (nested.length && indent <= nested.at(-1)!.indent) nested.pop();

    const activeSection: SectionKind = indent === 0 ? "top" : (nested.at(-1)?.kind ?? section);

    if (indent === 0) {
      const headMatch = codeText.match(/^([a-z][a-z0-9-]*)(.*)$/i);
      if (headMatch) {
        const kw = headMatch[1]!.toLowerCase();
        const kwEnd = codeStart + kw.length;
        const restStart = kwEnd;

        if (HEADER_KEYWORDS.has(kw) && source[restStart] === ":") {
          section = "top";
          push(codeStart, kwEnd, "keyword");
          push(restStart, restStart + 1, "operator");
          let valStart = restStart + 1;
          while (valStart < codeEnd && isWs(source[valStart]!)) valStart++;
          if (valStart < codeEnd) {
            push(valStart, codeEnd, "string");
          }
        } else if (
          SECTION_KEYWORDS.has(kw) &&
          (codeText.endsWith(":") || (kw === "description" && source[restStart] === ":"))
        ) {
          section = kw as SectionKind;
          push(codeStart, kwEnd, "keyword");
          const colonIdx = source.indexOf(":", restStart);
          if (colonIdx < codeEnd) push(colonIdx, colonIdx + 1, "operator");
        } else if (kw === "slice" || kw === "shape" || kw === "subcomponent" || kw === "build") {
          section = kw;
          push(codeStart, kwEnd, "keyword");
          let scanEnd = codeEnd;
          if (codeText.endsWith(":")) {
            const colonIdx = source.lastIndexOf(":", codeEnd - 1);
            scanEnd = colonIdx;
            tokenizeExpr(restStart, scanEnd);
            push(colonIdx, colonIdx + 1, "operator");
          } else {
            tokenizeExpr(restStart, scanEnd);
          }
        } else {
          tokenizeExpr(codeStart, codeEnd);
        }
      }
    } else if (activeSection === "slice") {
      // Pipe-delimited slice row
      if (codeText.startsWith("|")) {
        let p = codeStart;
        while (p < codeEnd) {
          const nextPipe = source.indexOf("|", p + 1);
          if (source[p] === "|") push(p, p + 1, "punct");
          if (nextPipe === -1 || nextPipe >= codeEnd) {
            if (p + 1 < codeEnd) tokenizePipeCell(p + 1, codeEnd);
            break;
          }
          tokenizePipeCell(p + 1, nextPipe);
          p = nextPipe;
        }
      } else {
        tokenizeExpr(codeStart, codeEnd);
      }
    } else if (activeSection === "legend") {
      const eqRel = codeText.indexOf("=");
      if (eqRel > 0) {
        let symEnd = codeStart + eqRel;
        while (symEnd > codeStart && isWs(source[symEnd - 1]!)) symEnd--;
        push(codeStart, symEnd, "symbol");
        push(codeStart + eqRel, codeStart + eqRel + 1, "operator");
        let valStart = codeStart + eqRel + 1;
        while (valStart < codeEnd && isWs(source[valStart]!)) valStart++;
        let valEnd = codeEnd;
        while (valEnd > valStart && isWs(source[valEnd - 1]!)) valEnd--;
        if (valStart < valEnd) {
          const rhs = source.slice(valStart, valEnd);
          const clean = rhs.replace(/^minecraft:/, "");
          if (/^[a-z0-9_]+$/.test(clean) && (!isBlock || isBlock(clean))) {
            push(valStart, valEnd, "block");
          } else if (/^[a-z_][a-z0-9_-]*$/i.test(rhs)) {
            push(valStart, valEnd, varNames.has(rhs) ? "variable" : "unknown");
          } else {
            tokenizeExpr(valStart, valEnd);
          }
        }
      } else {
        push(codeStart, codeEnd, "symbol");
      }
    } else if (activeSection === "imports") {
      const eqRel = codeText.indexOf("=");
      if (eqRel > 0) {
        let aliasEnd = codeStart + eqRel;
        while (aliasEnd > codeStart && isWs(source[aliasEnd - 1]!)) aliasEnd--;
        push(codeStart, aliasEnd, "variable");
        push(codeStart + eqRel, codeStart + eqRel + 1, "operator");
        tokenizeExpr(codeStart + eqRel + 1, codeEnd);
      } else {
        push(codeStart, codeEnd, "variable");
      }
    } else if (activeSection === "params" || activeSection === "derived") {
      const assignMatch = codeText.match(/^([a-z_][a-z0-9_-]*|\[[^\]=]*\])(\s*)(=)/i);
      if (assignMatch && !codeText.startsWith(">>")) {
        const nameLen = assignMatch[1]!.length;
        const eqOff = codeStart + nameLen + assignMatch[2]!.length;
        if (codeText.startsWith("[")) tokenizeExpr(codeStart, codeStart + nameLen);
        else push(codeStart, codeStart + nameLen, "variable");
        push(eqOff, eqOff + 1, "operator");
        tokenizeExpr(eqOff + 1, codeEnd);
      } else {
        tokenizeExpr(codeStart, codeEnd);
      }
    } else if (activeSection === "shape" && /^(?:draw|punch)(?![\w-])/.test(codeText)) {
      const kwEnd = codeStart + (codeText.startsWith("draw") ? 4 : 5);
      push(codeStart, kwEnd, "keyword");
      tokenizeExpr(kwEnd, codeEnd);
    } else if (
      activeSection === "build" ||
      activeSection === "subcomponent" ||
      activeSection === "shape"
    ) {
      const branch = codeText.match(/^(?:if|else-if|else)(?![\w-])/)?.[0];
      if (branch && activeSection !== "shape") {
        push(codeStart, codeStart + branch.length, "keyword");
        tokenizeExpr(codeStart + branch.length, codeEnd);
      } else if (/^insert(?:\s|$)/i.test(codeText)) {
        const kwEnd = codeStart + 6;
        push(codeStart, kwEnd, "keyword");
        tokenizeExpr(kwEnd, codeEnd);
      } else if (/^(?:slice|shape)(?:\s|\{|:|$)/i.test(codeText)) {
        const kwEnd = codeStart + 5;
        const kind = codeText.slice(0, 5).toLowerCase() as "slice" | "shape";
        push(codeStart, kwEnd, "keyword");
        if (codeText.endsWith(":")) {
          const colonIdx = source.lastIndexOf(":", codeEnd - 1);
          tokenizeExpr(kwEnd, colonIdx);
          push(colonIdx, colonIdx + 1, "operator");
          nested.push({ kind, indent });
        } else {
          tokenizeExpr(kwEnd, codeEnd);
        }
      } else if (activeSection !== "build" && /^(params|derived|legend)\s*:$/i.test(codeText)) {
        const kw = codeText.slice(0, codeText.indexOf(":")).trim().toLowerCase() as
          | "params"
          | "derived"
          | "legend";
        push(codeStart, codeStart + kw.length, "keyword");
        const colonIdx = source.lastIndexOf(":", codeEnd - 1);
        if (colonIdx >= codeStart) push(colonIdx, colonIdx + 1, "operator");
        nested.push({ kind: kw, indent });
      } else {
        tokenizeExpr(codeStart, codeEnd);
      }
    } else if (activeSection === "notes") {
      const noteMatch = codeText.match(/^(\d+)(\s*)(=)/);
      if (noteMatch) {
        const numEnd = codeStart + noteMatch[1]!.length;
        const eqOff = numEnd + noteMatch[2]!.length;
        push(codeStart, numEnd, "number");
        push(eqOff, eqOff + 1, "operator");
        let afterEq = eqOff + 1;
        while (afterEq < codeEnd && isWs(source[afterEq]!)) afterEq++;
        // Optional `{ inventory: [...] }` block before free-form note description
        if (afterEq < codeEnd && source[afterEq] === "{") {
          let depth = 0;
          let quote: string | null = null;
          let closeIdx = -1;
          for (let j = afterEq; j < codeEnd; j++) {
            const ch = source[j]!;
            if (quote) {
              if (ch === "\\" && j + 1 < codeEnd) j++;
              else if (ch === quote) quote = null;
            } else if (isQuoteMark(ch)) {
              quote = ch;
            } else if (ch === "{") {
              depth++;
            } else if (ch === "}") {
              depth--;
              if (depth === 0) {
                closeIdx = j;
                break;
              }
            }
          }
          if (closeIdx !== -1) {
            tokenizeExpr(afterEq, closeIdx + 1);
          } else {
            tokenizeExpr(afterEq, codeEnd);
          }
        }
      }
    }

    if (commentRel !== -1) {
      push(pos + commentRel, lineEnd, "comment");
    }

    pos = nl === -1 ? source.length : nl + 1;
  }

  return {
    from: Uint32Array.from(fromArr),
    to: Uint32Array.from(toArr),
    cls: Uint8Array.from(clsArr),
  };
}
