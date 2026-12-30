import { LAYOUTS, readAttribute, type Attribute } from "./tags";
import type {
  BranchNode,
  BuildNode,
  ComposeBody,
  ComposeItemNode,
  DerivedDeclNode,
  Diagnostic,
  DocumentNode,
  ExprNode,
  ImportDeclNode,
  InsertNode,
  LabelNode,
  LegendEntryNode,
  NoteDeclNode,
  OptionsBagNode,
  ParamDeclNode,
  RawCellToken,
  RawGridRow,
  ShapeNode,
  ShapeStepNode,
  SliceNode,
  Span,
  SubcomponentNode,
  Tier,
} from "./ast";
import { hasBlocks, needsPlane } from "./ast";
import {
  isQuoteMark,
  createSourceMap,
  findMatchingDelimiter,
  parseExpr,
  parseOptionsBag,
} from "./expr";
import { PLACING, unknownOptions } from "./options";

export const BLOCK_ALIASES: Record<string, string> = {
  redstone_dust: "redstone_wire",
  redstone_comparator: "comparator",
  redstone_repeater: "repeater",
  wall_torch: "redstone_torch",
};

interface LineInfo {
  index: number; // 0-based line index
  lineNo: number; // 1-based line number
  start: number; // UTF-16 offset of line start
  end: number; // UTF-16 offset before \r/\n
  indent: number;
  hasTabIndent: boolean;
  contentStart: number;
  contentEnd: number;
  text: string; // trimmed line content
  blank: boolean;
  comment: boolean;
}

function scanLines(source: string): LineInfo[] {
  const lines: LineInfo[] = [];
  let offset = 0;
  let index = 0;
  while (offset <= source.length) {
    let end = source.indexOf("\n", offset);
    const hasNewline = end !== -1;
    if (!hasNewline) end = source.length;
    const rawEnd = end > offset && source[end - 1] === "\r" ? end - 1 : end;

    let p = offset;
    let hasTabIndent = false;
    while (p < rawEnd && (source[p] === " " || source[p] === "\t")) {
      if (source[p] === "\t") hasTabIndent = true;
      p++;
    }
    const indent = p - offset;
    let q = rawEnd;
    while (q > p && (source[q - 1] === " " || source[q - 1] === "\t")) q--;
    const text = source.slice(p, q);
    lines.push({
      index,
      lineNo: index + 1,
      start: offset,
      end: rawEnd,
      indent,
      hasTabIndent,
      contentStart: p,
      contentEnd: q,
      text,
      blank: text.length === 0,
      comment: text.startsWith("#"),
    });

    if (!hasNewline) break;
    offset = end + 1;
    index++;
  }
  return lines;
}

/** Strips trailing `# ...` comment outside of string literals. Returns adjusted end offset. */
export function stripInlineComment(source: string, start: number, end: number): number {
  let i = start;
  while (i < end) {
    const ch = source[i];
    if (isQuoteMark(ch)) {
      const q = ch;
      i++;
      while (i < end) {
        if (source[i] === "\\") i += 2;
        else if (source[i] === q) {
          i++;
          break;
        } else i++;
      }
      continue;
    }
    if (ch === "#") {
      let trimmed = i;
      while (trimmed > start && (source[trimmed - 1] === " " || source[trimmed - 1] === "\t")) {
        trimmed--;
      }
      return trimmed;
    }
    i++;
  }
  return end;
}

const SHAPE = /^shape(?:\s|:|\{|$)/;
/** What starts a branch, also as other languages write it. */
const BRANCH = /^(?:if|else[ -]if|else|elseif|elsif|elif)(?![\w-])/;
const VALID_IDENT = /^[a-zA-Z_](?:[a-zA-Z0-9_]|-(?=[a-zA-Z0-9_]))*$/;

export interface ParseOptions {
  isBlock?: (id: string) => boolean;
}

export function parseDocument(source: string, opts: ParseOptions = {}): DocumentNode {
  const sourceMap = createSourceMap(source);
  const lines = scanLines(source);
  const errors: Diagnostic[] = [];
  const warnings: Diagnostic[] = [];

  const doc: DocumentNode = {
    source,
    tags: [],
    attributes: {},
    imports: [],
    params: [],
    derived: [],
    legend: [],
    slices: [],
    shapes: [],
    subcomponents: [],
    notes: [],
    errors,
    warnings,
  };

  const addError = (message: string, start: number, end: number, fix?: Diagnostic["fix"]) => {
    errors.push({
      message,
      span: sourceMap.spanAt(start, Math.max(end, start + 1)),
      ...(fix ? { fix } : {}),
    });
  };

  const addWarning = (message: string, start: number, end: number) => {
    warnings.push({ message, span: sourceMap.spanAt(start, end) });
  };

  // Validate no tab indentation on non-blank lines.
  for (const line of lines) {
    if (!line.blank && line.hasTabIndent) {
      addError(
        `Line ${line.lineNo}: use spaces instead of tabs for indentation.`,
        line.start,
        line.contentStart,
      );
    }
  }

  let idx = 0;

  const lineIndexForOffset = (offset: number): number => {
    let lo = 0;
    let hi = lines.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lines[mid].start <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };

  /**
   * Collects consecutive lines indented deeper than `parentIndent`.
   * Blank lines inside the block are preserved if followed by another indented line.
   */
  const collectBlockEnd = (startIdx: number, parentIndent: number): number => {
    let i = startIdx;
    let lastContent = startIdx - 1;
    while (i < lines.length) {
      const l = lines[i];
      if (l.blank) {
        i++;
        continue;
      }
      if (l.indent > parentIndent) {
        lastContent = i;
        i++;
        continue;
      }
      break;
    }
    return lastContent + 1;
  };

  const isQuote = (at: number) => source[at] === '"' || source[at] === "'";

  /** Reads the text in quotes at `start`, on `line`, or reports what is wrong with it. */
  const readQuoted = (start: number, line: LineInfo, what: string): LabelNode | undefined => {
    const quote = source[start];
    let text = "";
    let pos = start + 1;
    while (pos < line.contentEnd && source[pos] !== quote) {
      if (source[pos] === "\\" && pos + 1 < line.contentEnd) pos++;
      text += source[pos++];
    }
    if (pos >= line.contentEnd) {
      addError(`Line ${line.lineNo}: unterminated ${what}.`, start, line.contentEnd);
      return undefined;
    }
    if (!text.trim()) {
      addError(`Line ${line.lineNo}: ${what} cannot be empty.`, start, pos + 1);
      return undefined;
    }
    return { text, span: sourceMap.spanAt(start, pos + 1) };
  };

  /** Whether the word `as` is at `pos`, before a label. */
  const isAs = (pos: number) =>
    source.startsWith("as", pos) &&
    !/[\w-]/.test(source[pos + 2] ?? "") &&
    !/[\w-]/.test(source[pos - 1] ?? "");

  /** Reads the label of the `as` at `pos`, or reports what is wrong with it. */
  const readLabel = (pos: number, line: LineInfo): LabelNode | undefined => {
    let start = pos + 2;
    while (source[start] === " " || source[start] === "\t") start++;
    if (isQuote(start)) return readQuoted(start, line, "label");
    addError(`Line ${line.lineNo}: as takes a label in quotes, such as as "walls".`, pos, pos + 2);
    return undefined;
  };

  /**
   * Parses a header of the form:
   *   `slice ["name" | as "label"] [{ ... }]:`  or  `subcomponent "name" [{ ... }]:`  or  `build [{ ... }]:`
   * Supports multiline `{ ... }` inside the header. Returns next line index after the header.
   */
  const parseBlockHeader = (
    lineIdx: number,
    keyword: "slice" | "shape" | "subcomponent" | "build",
    requireName: boolean,
    allowName: boolean,
  ): {
    name?: string;
    nameSpan?: ReturnType<typeof sourceMap.spanAt>;
    label?: LabelNode;
    options?: OptionsBagNode;
    headerEndOffset: number;
    nextLineIdx: number;
    ok: boolean;
  } => {
    const first = lines[lineIdx];
    let pos = first.contentStart + keyword.length;
    const skipWs = () => {
      while (pos < source.length && (source[pos] === " " || source[pos] === "\t")) pos++;
    };
    skipWs();

    let name: string | undefined;
    let nameSpan: ReturnType<typeof sourceMap.spanAt> | undefined;

    if (allowName && isQuote(pos)) {
      const quoted = readQuoted(pos, first, `${keyword} name`);
      if (!quoted)
        return { headerEndOffset: first.contentEnd, nextLineIdx: lineIdx + 1, ok: false };
      name = quoted.text;
      nameSpan = quoted.span;
      pos = nameSpan.end;
      skipWs();
    } else if (requireName) {
      addError(
        `Line ${first.lineNo}: ${keyword} requires a quoted name (e.g. ${keyword} "ab":).`,
        first.contentStart,
        first.contentEnd,
      );
      return { headerEndOffset: first.contentEnd, nextLineIdx: lineIdx + 1, ok: false };
    }

    let label: LabelNode | undefined;
    if ((keyword === "slice" || keyword === "shape") && isAs(pos)) {
      const written = readLabel(pos, first);
      if (!written)
        return { headerEndOffset: first.contentEnd, nextLineIdx: lineIdx + 1, ok: false };
      if (name)
        addError(
          `Line ${first.lineNo}: a ${keyword} has either a name, to insert it by, or a label. Write ${keyword} as "${written.text}" to place it here.`,
          pos,
          written.span.end,
        );
      else label = written;
      pos = written.span.end;
      skipWs();
    }

    let options: OptionsBagNode | undefined;
    if (pos < source.length && source[pos] === "{") {
      const closeBrace = findMatchingDelimiter(source, pos);
      if (closeBrace === -1) {
        addError(`Line ${first.lineNo}: unclosed "{" in ${keyword} options.`, pos, pos + 1);
        return { headerEndOffset: first.contentEnd, nextLineIdx: lineIdx + 1, ok: false };
      }
      const bagRes = parseOptionsBag(source, pos, closeBrace + 1, sourceMap);
      if (bagRes.error) {
        errors.push(bagRes.error);
      } else {
        options = bagRes.bag;
        errors.push(...unknownOptions(keyword, options));
        if (name && (keyword === "slice" || keyword === "shape"))
          for (const { key, keySpan: span } of options?.entries ?? [])
            if (PLACING.includes(key))
              errors.push({
                message: `Line ${span.line}: ${key} is for where a ${keyword} is placed, so it goes on its insert. Or write ${keyword} as "${name}" to place it here.`,
                span,
              });
      }
      pos = closeBrace + 1;
      skipWs();
    }

    const endLineIdx = lineIndexForOffset(pos);
    const endLine = lines[endLineIdx];
    const lineLimit = stripInlineComment(source, pos, endLine.contentEnd);
    while (pos < lineLimit && (source[pos] === " " || source[pos] === "\t")) pos++;

    if (pos >= lineLimit || source[pos] !== ":") {
      addError(
        `Line ${endLine.lineNo}: expected ":" at end of ${keyword} header.`,
        pos,
        Math.max(lineLimit, pos + 1),
      );
      return { headerEndOffset: lineLimit, nextLineIdx: endLineIdx + 1, ok: false };
    }
    pos++;
    while (pos < lineLimit && (source[pos] === " " || source[pos] === "\t")) pos++;
    if (pos < lineLimit) {
      addError(`Line ${endLine.lineNo}: unexpected text after ":".`, pos, lineLimit);
    }

    return {
      name,
      nameSpan,
      label,
      options,
      headerEndOffset: pos,
      nextLineIdx: endLineIdx + 1,
      ok: true,
    };
  };

  /** Parses a `slice` block (either top-level or nested inside `subcomponent`/`build`). */
  const parseSliceBlock = (headerLineIdx: number): { node: SliceNode; nextIdx: number } => {
    const headerLine = lines[headerLineIdx];
    const header = parseBlockHeader(headerLineIdx, "slice", false, true);
    const bodyStart = header.nextLineIdx;
    const bodyEnd = collectBlockEnd(bodyStart, headerLine.indent);

    const addUnusedLabel = ({ text, span }: LabelNode) =>
      addError(`Line ${span.line}: no layer follows the label "${text}".`, span.start, span.end);
    const layers: RawGridRow[][] = [];
    const layerLabels: NonNullable<SliceNode["layerLabels"]> = [];
    let currentLayer: RawGridRow[] = [];

    for (let i = bodyStart; i < bodyEnd; i++) {
      const l = lines[i];
      if (l.blank) {
        if (currentLayer.length > 0) {
          layers.push(currentLayer);
          currentLayer = [];
        }
        continue;
      }
      if (l.comment) continue;
      const effEnd = stripInlineComment(source, l.contentStart, l.contentEnd);
      if (effEnd <= l.contentStart) continue;

      const rowStr = source.slice(l.contentStart, effEnd);
      if (isAs(l.contentStart)) {
        const label = readLabel(l.contentStart, l);
        if (!label) continue;
        if (currentLayer.length)
          addError(
            `Line ${l.lineNo}: a label goes above a layer, so leave a blank line before it.`,
            l.contentStart,
            effEnd,
          );
        const rest = source.slice(label.span.end, effEnd).trim();
        if (rest)
          addError(
            rest === ":"
              ? `Line ${l.lineNo}: the label of a layer has no ":" after it.`
              : `Line ${l.lineNo}: unexpected text after the label.`,
            label.span.end,
            effEnd,
          );
        // Of two labels for one layer, the first would name nothing.
        if (layerLabels.at(-1)?.from === layers.length) addUnusedLabel(layerLabels.pop()!);
        layerLabels.push({ ...label, from: layers.length });
        continue;
      }
      if (!rowStr.startsWith("|")) {
        addError(
          `Line ${l.lineNo}: slice rows must be pipe-delimited (e.g. "| S | Rp:e2 | . |").`,
          l.contentStart,
          effEnd,
        );
        continue;
      }

      // Split on top-level `|` (ignoring pipes inside `{...}`, `[...]`, or quotes).
      const pipeOffsets: number[] = [];
      let p = l.contentStart;
      let braceDepth = 0;
      let bracketDepth = 0;
      while (p < effEnd) {
        const ch = source[p];
        if (isQuoteMark(ch)) {
          const q = ch;
          p++;
          while (p < effEnd) {
            if (source[p] === "\\") p += 2;
            else if (source[p] === q) {
              p++;
              break;
            } else p++;
          }
          continue;
        }
        if (ch === "{") braceDepth++;
        else if (ch === "}" && braceDepth > 0) braceDepth--;
        else if (ch === "[") bracketDepth++;
        else if (ch === "]" && bracketDepth > 0) bracketDepth--;
        else if (ch === "|" && braceDepth === 0 && bracketDepth === 0) {
          pipeOffsets.push(p);
        }
        p++;
      }

      if (pipeOffsets.length < 2) {
        addError(
          `Line ${l.lineNo}: slice row must have a closing "|" (e.g. "| S |").`,
          l.contentStart,
          effEnd,
        );
        continue;
      }
      const lastPipe = pipeOffsets[pipeOffsets.length - 1];
      let trail = lastPipe + 1;
      while (trail < effEnd && (source[trail] === " " || source[trail] === "\t")) trail++;
      if (trail < effEnd) {
        addError(`Line ${l.lineNo}: unexpected text after closing "|".`, trail, effEnd);
      }

      const cells: RawCellToken[] = [];
      for (let seg = 0; seg < pipeOffsets.length - 1; seg++) {
        let segStart = pipeOffsets[seg] + 1;
        let segEnd = pipeOffsets[seg + 1];
        while (segStart < segEnd && (source[segStart] === " " || source[segStart] === "\t")) {
          segStart++;
        }
        while (segEnd > segStart && (source[segEnd - 1] === " " || source[segEnd - 1] === "\t")) {
          segEnd--;
        }
        if (segStart === segEnd) {
          // Blank pipe cell `|   |` is air, equivalent to `.`.
          cells.push({
            raw: ".",
            notes: [],
            span: sourceMap.spanAt(pipeOffsets[seg] + 1, pipeOffsets[seg + 1]),
          });
          continue;
        }

        // Split the cell into top-level whitespace-delimited parts (preserving spaces inside `{...}` and `[...]`).
        const parts: Array<{ text: string; start: number; end: number }> = [];
        let cp = segStart;
        let cBrace = 0;
        let cBracket = 0;
        let partStart = -1;
        while (cp < segEnd) {
          const ch = source[cp];
          if ((ch === " " || ch === "\t") && cBrace === 0 && cBracket === 0) {
            if (partStart !== -1) {
              parts.push({ text: source.slice(partStart, cp), start: partStart, end: cp });
              partStart = -1;
            }
            cp++;
            continue;
          }
          if (partStart === -1) partStart = cp;
          if (ch === "{") cBrace++;
          else if (ch === "}" && cBrace > 0) cBrace--;
          else if (ch === "[") cBracket++;
          else if (ch === "]" && cBracket > 0) cBracket--;
          cp++;
        }
        if (partStart !== -1) {
          parts.push({ text: source.slice(partStart, segEnd), start: partStart, end: segEnd });
        }

        const first = parts[0];
        const notes: number[] = [];
        for (let k = 1; k < parts.length; k++) {
          const part = parts[k];
          if (/^\d+$/.test(part.text)) {
            if (first.text === ".") {
              addError(
                `Line ${l.lineNo}: note ${part.text} cannot be attached to air.`,
                part.start,
                part.end,
              );
            } else {
              notes.push(Number(part.text));
            }
          } else {
            addError(
              `Line ${l.lineNo}: unexpected "${part.text}" in cell (separate blocks with "|").`,
              part.start,
              part.end,
            );
          }
        }

        if (/^\d+$/.test(first.text)) {
          addError(
            `Line ${l.lineNo}: note ${first.text} must follow a block.`,
            first.start,
            first.end,
          );
          cells.push({ raw: ".", notes: [], span: sourceMap.spanAt(segStart, segEnd) });
        } else {
          cells.push({
            raw: first.text,
            notes,
            span: sourceMap.spanAt(segStart, segEnd),
          });
        }
      }

      if (cells.length > 0) {
        currentLayer.push({
          cells,
          line: l.lineNo,
          span: sourceMap.spanAt(l.contentStart, effEnd),
        });
      }
    }
    if (currentLayer.length > 0) layers.push(currentLayer);
    if (layers.length && layerLabels.at(-1)?.from === layers.length)
      addUnusedLabel(layerLabels.pop()!);

    if (header.ok && layers.length === 0) {
      addError(
        `Line ${headerLine.lineNo}: slice has no grid rows.`,
        headerLine.contentStart,
        headerLine.contentEnd,
      );
    }

    const lastSpanEnd =
      bodyEnd > bodyStart ? lines[bodyEnd - 1].contentEnd : header.headerEndOffset;
    const node: SliceNode = {
      kind: "slice",
      name: header.name,
      nameSpan: header.nameSpan,
      ...(header.label && { label: header.label }),
      options: header.options,
      layers,
      ...(layerLabels.length && { layerLabels }),
      span: sourceMap.spanAt(headerLine.contentStart, lastSpanEnd),
    };
    return { node, nextIdx: bodyEnd };
  };

  /** The blocks of a shape are one `block`, or a `fill` and a `border`. */
  const checkBlocks = (options: OptionsBagNode | undefined, line: string) => {
    const given = (name: string) => options?.entries.find(({ key }) => key === name);
    const block = given("block");
    if (!block) return;
    const { keySpan: span, value } = block;
    if (value.kind === "object")
      errors.push({
        message: `Line ${span.line}: write fill and border without block, as in ${line} { fill: smooth_stone, border: glass }.`,
        span,
      });
    else if (given("fill") || given("border"))
      errors.push({
        message: `Line ${span.line}: block is for all of it, so use fill and border instead.`,
        span,
      });
  };

  /** Parses an `insert <targetExpr> [{ options }]` statement (supporting multiline `{ ... }`). */
  const parseInsertStmt = (lineIdx: number): { node?: InsertNode; nextIdx: number } => {
    const line = lines[lineIdx];
    let pos = line.contentStart + "insert".length;
    while (pos < line.contentEnd && (source[pos] === " " || source[pos] === "\t")) pos++;
    const effLineEnd = stripInlineComment(source, pos, line.contentEnd);
    if (pos >= effLineEnd) {
      addError(
        `Line ${line.lineNo}: insert requires a component name or variable (e.g. insert "ab").`,
        line.contentStart,
        line.contentEnd,
      );
      return { nextIdx: lineIdx + 1 };
    }

    // Target expression: either quoted string or expression up to first top-level '{' on this line.
    let targetEnd = effLineEnd;
    let braceStart = -1;
    let label: LabelNode | undefined;
    let p = pos;
    let depth = 0;
    while (p < effLineEnd) {
      const ch = source[p];
      if (isQuoteMark(ch)) {
        const q = ch;
        p++;
        while (p < effLineEnd) {
          if (source[p] === "\\") p += 2;
          else if (source[p] === q) {
            p++;
            break;
          } else p++;
        }
        continue;
      }
      if (ch === "(" || ch === "[") depth++;
      else if (ch === ")" || ch === "]") depth--;
      else if (ch === "{" && depth === 0) {
        braceStart = p;
        targetEnd = p;
        break;
      } else if (depth === 0 && p > pos && isAs(p)) {
        targetEnd = p;
        label = readLabel(p, line);
        if (!label) return { nextIdx: collectBlockEnd(lineIdx + 1, line.indent) };
        p = label.span.end;
        while (p < effLineEnd && (source[p] === " " || source[p] === "\t")) p++;
        if (source[p] === "{" && p < effLineEnd) braceStart = p;
        else if (p < effLineEnd)
          addError(`Line ${line.lineNo}: unexpected text after the label.`, p, effLineEnd);
        break;
      }
      p++;
    }
    while (targetEnd > pos && (source[targetEnd - 1] === " " || source[targetEnd - 1] === "\t")) {
      targetEnd--;
    }

    const targetRes = parseExpr(source, pos, targetEnd, sourceMap);
    if (targetRes.error || !targetRes.node) {
      const written = source.slice(pos, targetEnd);
      const alias = written.match(/^([^\s."']+)\.[\w.-]+$/)?.[1];
      if (doc.imports.some((i) => i.alias === alias)) {
        addError(
          `Line ${line.lineNo}: a part of an import is written in quotes: insert "${written}".`,
          pos,
          targetEnd,
        );
      } else if (targetRes.error) errors.push(targetRes.error);
      return { nextIdx: lineIdx + 1 };
    }

    let options: OptionsBagNode | undefined;
    let stmtEnd = label?.span.end ?? targetEnd;
    let nextIdx = lineIdx + 1;

    if (braceStart !== -1) {
      const closeBrace = findMatchingDelimiter(source, braceStart);
      if (closeBrace === -1) {
        addError(
          `Line ${line.lineNo}: unclosed "{" in insert options.`,
          braceStart,
          braceStart + 1,
        );
        return { nextIdx: lineIdx + 1 };
      }
      const bagRes = parseOptionsBag(source, braceStart, closeBrace + 1, sourceMap);
      if (bagRes.error) {
        errors.push(bagRes.error);
      } else {
        options = bagRes.bag;
        errors.push(...unknownOptions("insert", options));
        checkBlocks(options, `insert ${source.slice(pos, targetEnd)}`);
      }
      stmtEnd = closeBrace + 1;
      const closeLineIdx = lineIndexForOffset(closeBrace);
      const closeLine = lines[closeLineIdx];
      const trailingEnd = stripInlineComment(source, closeBrace + 1, closeLine.contentEnd);
      let t = closeBrace + 1;
      while (t < trailingEnd && (source[t] === " " || source[t] === "\t")) t++;
      if (t < trailingEnd) {
        addError(
          isAs(t)
            ? `Line ${closeLine.lineNo}: a label goes before the options, as in insert "circle" as "floor" { ... }.`
            : `Line ${closeLine.lineNo}: unexpected text after insert options.`,
          t,
          trailingEnd,
        );
      }
      nextIdx = closeLineIdx + 1;
    }

    return {
      node: {
        kind: "insert",
        target: targetRes.node,
        ...(label && { label }),
        options,
        span: sourceMap.spanAt(line.contentStart, stmtEnd),
      },
      nextIdx,
    };
  };

  /**
   * Parses `draw <shape> [{ options }]` or `punch ...`. Any lines after it that are indented deeper belong to
   * it, so that `polygon` and its points can have lines of their own.
   */
  const parseShapeStep = (
    lineIdx: number,
    kind: "draw" | "punch",
  ): { node?: ShapeStepNode; nextIdx: number } => {
    const line = lines[lineIdx];
    const bodyStart = line.contentStart + kind.length;
    let endLineIdx = lineIdx;
    let pos = bodyStart;
    let end = pos;
    let braceStart = -1;
    let braceEnd = -1;
    for (;;) {
      let limit = stripInlineComment(source, pos, lines[endLineIdx].contentEnd);
      while (pos < limit) {
        const ch = source[pos];
        if (isQuoteMark(ch)) {
          pos++;
          while (pos < limit && source[pos] !== ch) pos += source[pos] === "\\" ? 2 : 1;
          pos++;
        } else if (ch === "[" || ch === "(" || ch === "{") {
          const close = findMatchingDelimiter(source, pos);
          if (close === -1) {
            addError(
              `Line ${lines[endLineIdx].lineNo}: unclosed "${ch}" in ${kind}.`,
              pos,
              pos + 1,
            );
            return { nextIdx: collectBlockEnd(lineIdx + 1, line.indent) };
          }
          if (ch === "{" && braceStart === -1) {
            braceStart = pos;
            braceEnd = close + 1;
          }
          pos = close + 1;
          endLineIdx = lineIndexForOffset(close);
          limit = stripInlineComment(source, pos, lines[endLineIdx].contentEnd);
        } else pos++;
      }
      end = limit;
      let next = endLineIdx + 1;
      while (next < lines.length && (lines[next].blank || lines[next].comment)) next++;
      if (next >= lines.length || lines[next].indent <= line.indent) break;
      endLineIdx = next;
      pos = lines[next].contentStart;
    }
    const nextIdx = endLineIdx + 1;

    const isSpace = (at: number) => /\s/.test(source[at]);
    const trim = (from: number, to: number) => {
      while (from < to && isSpace(from)) from++;
      while (to > from && isSpace(to - 1)) to--;
      return [from, to] as const;
    };
    const [targetStart, targetEnd] = trim(bodyStart, braceStart === -1 ? end : braceStart);
    if (targetStart === targetEnd) {
      addError(
        `Line ${line.lineNo}: ${kind} needs a shape, such as ${kind} "circle" or ${kind} polygon [[0, 0], [4, 0], [2, 3]].`,
        line.contentStart,
        line.contentEnd,
      );
      return { nextIdx };
    }

    const isPolygon = /^polygon(?![\w-])/.test(source.slice(targetStart, targetEnd));
    const polygonEnd = targetStart + "polygon".length;
    const [exprStart] = isPolygon ? trim(polygonEnd, targetEnd) : [targetStart];
    if (isPolygon && (exprStart === targetEnd || source[exprStart] === "(")) {
      addError(
        `Line ${line.lineNo}: polygon needs a list of points, such as polygon [[0, 0], [4, 0], [2, 3]].`,
        targetStart,
        targetEnd,
      );
      return { nextIdx };
    }
    const target = parseExpr(source, exprStart, targetEnd, sourceMap);
    if (target.error || !target.node) {
      if (target.error) errors.push(target.error);
      return { nextIdx };
    }

    let options: OptionsBagNode | undefined;
    if (braceStart !== -1) {
      const bagRes = parseOptionsBag(source, braceStart, braceEnd, sourceMap);
      if (bagRes.error) errors.push(bagRes.error);
      else options = bagRes.bag;
      errors.push(...unknownOptions(kind, options));
      if (kind === "draw") checkBlocks(options, 'draw "circle"');
      const params = isPolygon && options?.entries.find(({ key }) => key === "params");
      if (params)
        errors.push({
          message: `Line ${params.keySpan.line}: a polygon has no params.`,
          span: params.keySpan,
        });
      const [extraStart, extraEnd] = trim(braceEnd, end);
      if (extraStart < extraEnd) {
        addError(
          `Line ${sourceMap.spanAt(extraStart, extraEnd).line}: unexpected text after ${kind} options.`,
          extraStart,
          extraEnd,
        );
      }
    }
    return {
      node: {
        kind,
        target: target.node,
        ...(isPolygon && { polygonSpan: sourceMap.spanAt(targetStart, polygonEnd) }),
        options,
        span: sourceMap.spanAt(line.contentStart, braceStart === -1 ? targetEnd : braceEnd),
      },
      nextIdx,
    };
  };

  /** The shapes without a plane, which is a mistake for those with blocks. */
  const flatless: ShapeNode[] = [];

  /** Parses a `shape` block, at top level or in place inside `subcomponent` or `build`. */
  const parseShapeBlock = (headerIdx: number): { node: ShapeNode; nextIdx: number } => {
    const headerLine = lines[headerIdx];
    const header = parseBlockHeader(headerIdx, "shape", false, true);
    const bodyStart = header.nextLineIdx;
    const bodyEnd = collectBlockEnd(bodyStart, headerLine.indent);
    const params: ParamDeclNode[] = [];
    const derived: DerivedDeclNode[] = [];
    const steps: ShapeStepNode[] = [];
    const order = ["params:", "derived:", "draw / punch"];
    let latest = 0;

    let i = bodyStart;
    while (i < bodyEnd) {
      const l = lines[i];
      if (l.blank || l.comment) {
        i++;
        continue;
      }
      const effEnd = stripInlineComment(source, l.contentStart, l.contentEnd);
      const text = source.slice(l.contentStart, effEnd);
      const word = text.match(/^(params|derived)\s*:$/i)?.[1]?.toLowerCase();
      const step = text.match(/^(draw|punch)(?=[\s"'{]|$)/)?.[1] as "draw" | "punch" | undefined;
      if (!word && !step) {
        addError(
          `Line ${l.lineNo}: expected "params:", "derived:", "draw", or "punch" inside shape.`,
          l.contentStart,
          effEnd,
        );
        i++;
        continue;
      }
      const rank = step ? 2 : word === "params" ? 0 : 1;
      if (rank < latest) {
        addError(
          `Line ${l.lineNo}: "${order[rank]}" inside a shape should appear before "${order[latest]}" (expected order: params, derived, draw / punch).`,
          l.contentStart,
          effEnd,
          "section-order",
        );
      }
      latest = Math.max(latest, rank);
      if (step) {
        const res = parseShapeStep(i, step);
        if (res.node) steps.push(res.node);
        i = res.nextIdx;
      } else if (word === "params") {
        if (header.ok && !header.name) {
          addError(
            `Line ${l.lineNo}: a shape without a name cannot have params, as nothing can set them.`,
            l.contentStart,
            effEnd,
          );
        }
        i = parseParamsSection(i, params);
      } else i = parseDerivedSection(i, derived);
    }

    if (header.ok && latest < 2) {
      addError(
        `Line ${headerLine.lineNo}: shape draws nothing. Add a line such as draw "circle".`,
        headerLine.contentStart,
        headerLine.contentEnd,
      );
    }
    const node: ShapeNode = {
      kind: "shape",
      name: header.name,
      nameSpan: header.nameSpan,
      ...(header.label && { label: header.label }),
      options: header.options,
      ...(params.length ? { params } : {}),
      ...(derived.length ? { derived } : {}),
      steps,
      span: sourceMap.spanAt(
        headerLine.contentStart,
        bodyEnd > bodyStart ? lines[bodyEnd - 1].contentEnd : header.headerEndOffset,
      ),
    };
    if (header.ok && !header.options?.entries.some((e) => e.key === "plane")) flatless.push(node);
    return { node, nextIdx: bodyEnd };
  };

  /** Parses a `shape` in a `subcomponent` or `build`, which is placed right there. */
  const parseInlineShape = (lineIdx: number) => {
    const res = parseShapeBlock(lineIdx);
    if (res.node.name) {
      addError(
        `Line ${lines[lineIdx].lineNo}: write shape as "${res.node.name}" to place it here, or define it at top level to insert it.`,
        res.node.nameSpan!.start,
        res.node.nameSpan!.end,
      );
    }
    return res;
  };

  /** Reads what is on the line that starts a branch. Without parentheses or a colon it is still read, for its colours. */
  const parseBranchHeader = (lineIdx: number, last: number) => {
    const { lineNo, contentStart, contentEnd } = lines[lineIdx];
    const written = source.slice(contentStart).match(BRANCH)![0];
    const kind = written === "if" || written === "else" ? written : "else-if";
    const example = kind === "else" ? "else:" : `${kind} (condition):`;
    const fail = (what: string, start = contentStart, end = contentEnd) =>
      addError(`Line ${lineNo}: ${what}`, start, end);
    if (kind === "else-if" && written !== kind)
      fail(`write else-if instead of ${written}.`, contentStart, contentStart + written.length);

    let pos = contentStart + written.length;
    const skip = () => {
      while (source[pos] === " ") pos++;
    };
    skip();
    let condition: ExprNode | undefined;
    let endIdx = lineIdx;
    if (source[pos] === "(") {
      const close = findMatchingDelimiter(source, pos, lines[last - 1].contentEnd);
      if (close < 0) {
        fail(`unclosed "(" after ${kind}.`, pos, pos + 1);
        return { kind, end: contentEnd, nextIdx: lineIdx + 1 } as const;
      }
      if (kind === "else")
        fail("an else has no condition. Write else-if (condition): to have one.", pos, close + 1);
      else if (!source.slice(pos + 1, close).trim())
        fail(`${kind} needs a condition: ${example}`, pos, close + 1);
      else {
        const { node, error } = parseExpr(source, pos + 1, close, sourceMap);
        if (error) errors.push(error);
        condition = node;
      }
      pos = close + 1;
      while (lines[endIdx].contentEnd < pos) endIdx++;
      skip();
    } else if (kind !== "else") {
      fail(`the condition goes in parentheses: ${example}`);
      return { kind, end: contentEnd, nextIdx: lineIdx + 1 } as const;
    }
    const end = stripInlineComment(source, pos, lines[endIdx].contentEnd);
    const rest = source.slice(pos, end).trim();
    if (!rest.startsWith(":") && rest.endsWith(":"))
      fail(`the whole condition goes in parentheses: ${example}`);
    else if (!rest.startsWith(":")) fail(`missing ":" at the end: ${example}`);
    else if (rest !== ":") fail(`what is in the ${kind} goes on the lines below it.`, pos + 1, end);
    return { kind, condition, end: Math.max(pos, end), nextIdx: endIdx + 1 } as const;
  };

  /** Parses an `if` with the `else-if`s and `else` after it, whose items go in `body` with those around it. */
  const parseBranches = (
    lineIdx: number,
    bodyEnd: number,
    body: Required<ComposeBody>,
    within?: BranchNode,
  ): number => {
    const before: BranchNode[] = [];
    let i = lineIdx;
    let next = i;
    while (next < bodyEnd && BRANCH.test(lines[next].text)) {
      const line = lines[next];
      if (before.length && /^if\b/.test(line.text)) break;
      const { kind, condition, end, nextIdx } = parseBranchHeader(next, bodyEnd);
      const headerSpan = sourceMap.spanAt(line.contentStart, end);
      if (kind !== "if" && !before.length)
        errors.push({
          message: `Line ${line.lineNo}: this ${kind} has no if before it.`,
          span: headerSpan,
        });
      else if (before.at(-1)?.kind === "else")
        errors.push({
          message: `Line ${line.lineNo}: ${kind} cannot come after else, which goes last.`,
          span: headerSpan,
        });
      i = Math.min(bodyEnd, collectBlockEnd(nextIdx, line.indent));
      const last = i > nextIdx ? lines[i - 1].contentEnd : end;
      const branch: BranchNode = {
        kind,
        ...(condition ? { condition } : {}),
        before: [...before],
        ...(within ? { within } : {}),
        headerSpan,
        span: sourceMap.spanAt(line.contentStart, last),
      };
      body.branches.push(branch);
      if (!lines.slice(nextIdx, i).some(({ blank, comment }) => !blank && !comment))
        warnings.push({
          message: `Line ${line.lineNo}: there is nothing in this ${kind}. What goes in it is on the lines below it, further to the right.`,
          span: headerSpan,
        });
      parseComposeBody(nextIdx, i, body, branch);
      before.push(branch);
      for (next = i; next < bodyEnd && (lines[next].blank || lines[next].comment);) next++;
    }
    return i;
  };

  /** Parses the body of a `build` block or a branch: `insert` statements, and slices and shapes written in place. */
  const parseComposeBody = (
    bodyStart: number,
    bodyEnd: number,
    body: Required<ComposeBody>,
    within?: BranchNode,
  ) => {
    const place = (item: ComposeItemNode) => {
      if (within) item.when = within;
      body.items.push(item);
    };
    let i = bodyStart;
    while (i < bodyEnd) {
      const l = lines[i];
      if (l.blank || l.comment) {
        i++;
        continue;
      }
      if (/^insert(?:\s|$)/.test(l.text)) {
        const res = parseInsertStmt(i);
        if (res.node) place(res.node);
        i = res.nextIdx;
      } else if (/^slice(?:\s|:|\{|$)/.test(l.text)) {
        const res = parseSliceBlock(i);
        if (res.node.name) {
          addError(
            `Line ${l.lineNo}: write slice as "${res.node.name}" to place it here, or define it at top level to insert it.`,
            res.node.nameSpan!.start,
            res.node.nameSpan!.end,
          );
        }
        place(res.node);
        i = res.nextIdx;
      } else if (SHAPE.test(l.text)) {
        const res = parseInlineShape(i);
        place(res.node);
        i = res.nextIdx;
      } else if (BRANCH.test(l.text)) {
        i = parseBranches(i, bodyEnd, body, within);
      } else {
        addError(
          `Line ${l.lineNo}: expected "insert", "if", or an inline "slice:" or "shape:", inside ${within ? `${within.kind}` : "composition block"}.`,
          l.contentStart,
          l.contentEnd,
        );
        i++;
      }
    }
  };

  /** Reads what a line of `params:` or `derived:` declares: one name, or several as in `[wide, deep] = size`. */
  const readDeclared = (
    { lineNo, contentStart }: LineInfo,
    end: number,
    what: string,
    seen: Set<string>,
  ): Array<Pick<ParamDeclNode, "name" | "nameSpan" | "item">> | undefined => {
    const written = source.slice(contentStart, end);
    const inList = written.match(/^\[(.*)\]$/)?.[1];
    let at = contentStart + (inList === undefined ? 0 : 1);
    const found = (inList ?? written).split(",").map((part) => {
      const name = part.trim();
      const start = at + part.indexOf(name);
      at += part.length + 1;
      return { name, nameSpan: sourceMap.spanAt(start, start + name.length) };
    });
    if (inList === undefined && found.length > 1) {
      addError(
        `Line ${lineNo}: several names go in brackets: [${found.map(({ name }) => name).join(", ")}] = ...`,
        contentStart,
        end,
      );
      return undefined;
    }
    for (const { name, nameSpan } of found) {
      if (!VALID_IDENT.test(name)) {
        addError(`Line ${lineNo}: invalid ${what} name "${name}".`, nameSpan.start, nameSpan.end);
        return undefined;
      }
      if (seen.has(name))
        addError(
          `Line ${lineNo}: ${what} "${name}" is defined twice.`,
          nameSpan.start,
          nameSpan.end,
        );
      seen.add(name);
    }
    return inList === undefined
      ? found
      : found.map((name, index) => ({ ...name, item: { index, count: found.length } }));
  };

  /** Parses `params:` block into `target` (document root or subcomponent). */
  const parseParamsSection = (headerIdx: number, target: ParamDeclNode[] = doc.params): number => {
    const bodyStart = headerIdx + 1;
    const bodyEnd = collectBlockEnd(bodyStart, lines[headerIdx].indent);
    const seen = new Set<string>();
    let i = bodyStart;
    while (i < bodyEnd) {
      const l = lines[i];
      if (l.blank || l.comment) {
        i++;
        continue;
      }
      const effEnd = stripInlineComment(source, l.contentStart, l.contentEnd);
      const eq = source.indexOf("=", l.contentStart);
      if (eq === -1 || eq >= effEnd) {
        addError(
          `Line ${l.lineNo}: param declaration looks like "width = 10 { min: 1, max: 32 }".`,
          l.contentStart,
          effEnd,
        );
        i++;
        continue;
      }
      let nameEnd = eq;
      while (
        nameEnd > l.contentStart &&
        (source[nameEnd - 1] === " " || source[nameEnd - 1] === "\t")
      ) {
        nameEnd--;
      }
      const names = readDeclared(l, nameEnd, "parameter", seen);
      if (!names) {
        i++;
        continue;
      }

      let valStart = eq + 1;
      while (valStart < effEnd && (source[valStart] === " " || source[valStart] === "\t"))
        valStart++;

      // Check for an optional trailing `{ ... }` options bag after the default value.
      let valEnd = effEnd;
      let braceStart = -1;
      let p = valStart;
      let depth = 0;
      while (p < effEnd) {
        const ch = source[p];
        if (isQuoteMark(ch)) {
          const q = ch;
          p++;
          while (p < effEnd) {
            if (source[p] === "\\") p += 2;
            else if (source[p] === q) {
              p++;
              break;
            } else p++;
          }
          continue;
        }
        if (ch === "(" || ch === "[") depth++;
        else if (ch === ")" || ch === "]") depth--;
        else if (ch === "{" && depth === 0 && p > valStart) {
          braceStart = p;
          valEnd = p;
          break;
        }
        p++;
      }
      while (valEnd > valStart && (source[valEnd - 1] === " " || source[valEnd - 1] === "\t")) {
        valEnd--;
      }

      const defRes = parseExpr(source, valStart, valEnd, sourceMap);
      if (defRes.error || !defRes.node) {
        if (defRes.error) errors.push(defRes.error);
        i++;
        continue;
      }

      let options: OptionsBagNode | undefined;
      let declEnd = valEnd;
      let nextIdx = i + 1;
      if (braceStart !== -1) {
        const closeBrace = findMatchingDelimiter(source, braceStart);
        if (closeBrace === -1) {
          addError(`Line ${l.lineNo}: unclosed "{" in param options.`, braceStart, braceStart + 1);
          i++;
          continue;
        }
        const bagRes = parseOptionsBag(source, braceStart, closeBrace + 1, sourceMap);
        if (bagRes.error) errors.push(bagRes.error);
        else options = bagRes.bag;
        errors.push(...unknownOptions("param", options));
        declEnd = closeBrace + 1;
        nextIdx = lineIndexForOffset(closeBrace) + 1;
      }

      const span = sourceMap.spanAt(l.contentStart, declEnd);
      for (const name of names) target.push({ ...name, defaultValue: defRes.node, options, span });
      i = nextIdx;
    }
    return bodyEnd;
  };

  /** Parses `derived:` block (supporting multiline indented continuations like `>>` chains). */
  const parseDerivedSection = (
    headerIdx: number,
    target: DerivedDeclNode[] = doc.derived,
  ): number => {
    const bodyStart = headerIdx + 1;
    const bodyEnd = collectBlockEnd(bodyStart, lines[headerIdx].indent);
    const seen = new Set<string>();
    let i = bodyStart;
    while (i < bodyEnd) {
      const l = lines[i];
      if (l.blank || l.comment) {
        i++;
        continue;
      }
      const effEnd = stripInlineComment(source, l.contentStart, l.contentEnd);
      const eq = source.indexOf("=", l.contentStart);
      if (eq === -1 || eq >= effEnd) {
        addError(
          `Line ${l.lineNo}: derived declaration looks like "items = delay-ticks / 8 >> round".`,
          l.contentStart,
          effEnd,
        );
        i++;
        continue;
      }
      let nameEnd = eq;
      while (
        nameEnd > l.contentStart &&
        (source[nameEnd - 1] === " " || source[nameEnd - 1] === "\t")
      ) {
        nameEnd--;
      }
      const names = readDeclared(l, nameEnd, "derived variable", seen);
      if (!names) {
        i++;
        continue;
      }

      // Include any strictly deeper-indented continuation lines (e.g. multiline >> pipe chains).
      let j = i + 1;
      let exprEnd = effEnd;
      while (j < bodyEnd) {
        const nextLine = lines[j];
        if (nextLine.blank || nextLine.comment) {
          j++;
          continue;
        }
        if (nextLine.indent > l.indent) {
          exprEnd = stripInlineComment(source, nextLine.contentStart, nextLine.contentEnd);
          j++;
          continue;
        }
        break;
      }
      let exprStart = eq + 1;
      while (exprStart < exprEnd && (source[exprStart] === " " || source[exprStart] === "\t")) {
        exprStart++;
      }

      const exprRes = parseExpr(source, exprStart, exprEnd, sourceMap);
      if (exprRes.error || !exprRes.node) {
        if (exprRes.error) errors.push(exprRes.error);
      } else {
        const span = sourceMap.spanAt(l.contentStart, exprEnd);
        for (const name of names) target.push({ ...name, expr: exprRes.node, span });
      }
      i = j;
    }
    return bodyEnd;
  };

  /** Parses `imports:` block. */
  const parseImportsSection = (headerIdx: number): number => {
    const bodyStart = headerIdx + 1;
    const bodyEnd = collectBlockEnd(bodyStart, lines[headerIdx].indent);
    const seen = new Set<string>();
    for (let i = bodyStart; i < bodyEnd; i++) {
      const l = lines[i];
      if (l.blank || l.comment) continue;
      const effEnd = stripInlineComment(source, l.contentStart, l.contentEnd);
      const lineStr = source.slice(l.contentStart, effEnd);
      const m = lineStr.match(/^([^\s=]+)\s*=\s*(["'])([^"']+)\2$/);
      if (!m) {
        addError(
          `Line ${l.lineNo}: import entry looks like 'clock = "components/etho-hopper-clock/vertical"'.`,
          l.contentStart,
          effEnd,
        );
        continue;
      }
      const alias = m[1];
      const path = m[3];
      if (!VALID_IDENT.test(alias)) {
        addError(
          `Line ${l.lineNo}: invalid import alias "${alias}".`,
          l.contentStart,
          l.contentStart + alias.length,
        );
        continue;
      }
      if (seen.has(alias)) {
        addError(
          `Line ${l.lineNo}: import alias "${alias}" is defined twice.`,
          l.contentStart,
          l.contentStart + alias.length,
        );
        continue;
      }
      seen.add(alias);
      const pathStart = source.indexOf(m[2], l.contentStart + alias.length);
      const entry: ImportDeclNode = {
        alias,
        aliasSpan: sourceMap.spanAt(l.contentStart, l.contentStart + alias.length),
        path,
        pathSpan: sourceMap.spanAt(pathStart, effEnd),
        span: sourceMap.spanAt(l.contentStart, effEnd),
      };
      doc.imports.push(entry);
    }
    return bodyEnd;
  };

  /** Parses `legend:` block into `target` (document root or subcomponent). */
  const parseLegendSection = (
    headerIdx: number,
    target: LegendEntryNode[] = doc.legend,
  ): number => {
    const bodyStart = headerIdx + 1;
    const bodyEnd = collectBlockEnd(bodyStart, lines[headerIdx].indent);
    const seen = new Set<string>();
    for (let i = bodyStart; i < bodyEnd; i++) {
      const l = lines[i];
      if (l.blank || l.comment) continue;
      const effEnd = stripInlineComment(source, l.contentStart, l.contentEnd);
      const eq = source.indexOf("=", l.contentStart);
      if (eq === -1 || eq >= effEnd) {
        addError(`Line ${l.lineNo}: legend entry looks like "H = hopper".`, l.contentStart, effEnd);
        continue;
      }
      let symEnd = eq;
      while (
        symEnd > l.contentStart &&
        (source[symEnd - 1] === " " || source[symEnd - 1] === "\t")
      ) {
        symEnd--;
      }
      const symbol = source.slice(l.contentStart, symEnd);
      if (!symbol || /[\s:=+]/.test(symbol)) {
        addError(`Line ${l.lineNo}: legend entry looks like "H = hopper".`, l.contentStart, effEnd);
        continue;
      }
      const symStart = l.contentStart;
      if (symbol === ".") {
        addError(`Line ${l.lineNo}: "." is reserved for air.`, symStart, symEnd);
        continue;
      }
      if (/^\d+$/.test(symbol)) {
        addError(
          `Line ${l.lineNo}: a legend symbol cannot be only digits, those are note numbers.`,
          symStart,
          symEnd,
        );
        continue;
      }
      if (seen.has(symbol)) {
        addError(`Line ${l.lineNo}: symbol "${symbol}" is defined twice.`, symStart, symEnd);
        continue;
      }

      let rhsStart = eq + 1;
      while (rhsStart < effEnd && (source[rhsStart] === " " || source[rhsStart] === "\t")) {
        rhsStart++;
      }
      let rhsEnd = effEnd;
      while (rhsEnd > rhsStart && (source[rhsEnd - 1] === " " || source[rhsEnd - 1] === "\t")) {
        rhsEnd--;
      }
      if (rhsStart >= rhsEnd) {
        addError(`Line ${l.lineNo}: legend entry looks like "H = hopper".`, l.contentStart, effEnd);
        continue;
      }
      const rhsText = source.slice(rhsStart, rhsEnd);
      const nsMatch = rhsText.match(/^minecraft:([a-z0-9_]+)$/);

      seen.add(symbol);
      let blockId = "";
      let expr: LegendEntryNode["expr"];
      if (nsMatch) {
        const aliased = BLOCK_ALIASES[nsMatch[1]] ?? nsMatch[1];
        if (opts.isBlock && !opts.isBlock(aliased)) {
          addError(
            `Line ${l.lineNo}: "${rhsText}" is not a known Minecraft block id.`,
            rhsStart,
            rhsEnd,
          );
          continue;
        }
        blockId = aliased;
      } else {
        const parsed = parseExpr(source, rhsStart, rhsEnd, sourceMap);
        if (parsed.error || !parsed.node || parsed.node.kind === "cell") {
          // Direction, state, rider and blockstate notation is the likeliest mistake here.
          const modifier = rhsText.match(/^(?:minecraft:)?[a-z0-9_]+(:[^\s]+|\[.*\]|\+[^\s]+)$/i);
          if (modifier) {
            addError(
              `Line ${l.lineNo}: a legend entry names only the block. Write "${modifier[1]}" where you use it, as in "${symbol}${modifier[1]}".`,
              rhsStart,
              rhsEnd,
            );
          } else if (parsed.error) {
            errors.push({
              ...parsed.error,
              message: `Line ${l.lineNo}: ${parsed.error.message}`,
            });
          }
          continue;
        }
        expr = parsed.node;
        if (expr.kind === "ident") {
          const aliased = BLOCK_ALIASES[expr.name] ?? expr.name;
          if (!opts.isBlock || opts.isBlock(aliased)) {
            blockId = aliased;
          }
        }
      }

      const entry: LegendEntryNode = {
        symbol,
        symbolSpan: sourceMap.spanAt(symStart, symEnd),
        blockId,
        ...(expr && { expr }),
        blockIdSpan: sourceMap.spanAt(rhsStart, rhsEnd),
        span: sourceMap.spanAt(l.contentStart, rhsEnd),
      };
      target.push(entry);
    }
    return bodyEnd;
  };

  /** Parses `notes:` block. */
  const parseNotesSection = (headerIdx: number): number => {
    const bodyStart = headerIdx + 1;
    const bodyEnd = collectBlockEnd(bodyStart, lines[headerIdx].indent);
    const seen = new Set<number>();
    let i = bodyStart;
    while (i < bodyEnd) {
      const l = lines[i];
      if (l.blank || l.comment) {
        i++;
        continue;
      }
      const m = l.text.match(/^(\d+)\s*[=:]\s*(.*)$/);
      if (!m) {
        addError(
          `Line ${l.lineNo}: note looks like "1 = description".`,
          l.contentStart,
          l.contentEnd,
        );
        i++;
        continue;
      }
      const num = Number(m[1]);
      if (seen.has(num)) {
        addError(`Line ${l.lineNo}: note ${num} is defined twice.`, l.contentStart, l.contentEnd);
        i++;
        continue;
      }
      seen.add(num);

      const sepPos = l.contentStart + l.text.indexOf(m[1]) + m[1].length;
      let valStart = sepPos;
      while (
        valStart < l.contentEnd &&
        (source[valStart] === " " ||
          source[valStart] === "\t" ||
          source[valStart] === "=" ||
          source[valStart] === ":")
      ) {
        valStart++;
      }

      if (valStart < l.contentEnd && source[valStart] === "{") {
        const closeBrace = findMatchingDelimiter(source, valStart);
        if (closeBrace === -1) {
          addError(`Line ${l.lineNo}: unclosed "{" in note ${num}.`, valStart, valStart + 1);
          i++;
          continue;
        }
        const exprRes = parseExpr(source, valStart, closeBrace + 1, sourceMap);
        if (exprRes.error) {
          errors.push(exprRes.error);
          i = lineIndexForOffset(closeBrace) + 1;
          continue;
        }
        const closeLineIdx = lineIndexForOffset(closeBrace);
        const closeLine = lines[closeLineIdx];
        const text = source.slice(closeBrace + 1, closeLine.contentEnd).trim();
        const note: NoteDeclNode = {
          number: num,
          contentsExpr: exprRes.node,
          text,
          span: sourceMap.spanAt(l.contentStart, closeLine.contentEnd),
        };
        doc.notes.push(note);
        i = closeLineIdx + 1;
      } else {
        const text = source.slice(valStart, l.contentEnd).trim();
        doc.notes.push({
          number: num,
          text,
          span: sourceMap.spanAt(l.contentStart, l.contentEnd),
        });
        i++;
      }
    }
    return bodyEnd;
  };

  /** Reads the free text of `description:`, in which nothing has a meaning of its own. */
  const parseDescription = (headerIdx: number, first: string): number => {
    const bodyEnd = collectBlockEnd(headerIdx + 1, lines[headerIdx].indent);
    const body = lines.slice(headerIdx + 1, bodyEnd);
    const indent = Math.min(...body.filter((l) => !l.blank).map((l) => l.indent));
    doc.description = [
      first,
      ...body.map((l) => " ".repeat(l.blank ? 0 : l.indent - indent) + l.text),
    ]
      .join("\n")
      .trim();
    return bodyEnd;
  };

  // Top-level loop
  const seenPartNames = new Set<string>();
  const checkPartName = (name: string, { start, end, line }: Span) => {
    if (seenPartNames.has(name))
      addError(`Line ${line}: "${name}" is already defined in this schematic.`, start, end);
    seenPartNames.add(name);
  };
  // Canonical top-level order: header (0) -> description (0.5) -> imports (1) -> params (2) -> derived (3)
  // -> legend (4) -> slice/shape/subcomponent (5) -> build (6) -> notes (7)
  let topMaxRank = -1;
  let topMaxSection = "";
  const checkTopOrder = (
    rank: number,
    label: string,
    start: number,
    end: number,
    lineNo: number,
  ) => {
    if (rank < topMaxRank) {
      addError(
        `Line ${lineNo}: "${label}" should appear before "${topMaxSection}" (expected order: header, description, imports, params, derived, legend, slices/shapes/subcomponents, build, notes).`,
        start,
        end,
        "section-order",
      );
    } else if (rank > topMaxRank) {
      topMaxRank = rank;
      topMaxSection = label;
    }
  };

  while (idx < lines.length) {
    const l = lines[idx];
    if (l.blank) {
      idx++;
      continue;
    }
    if (l.comment) {
      if (l.indent === 0 && doc.title === undefined) {
        const title = l.text.slice(1).trim();
        if (title) doc.title = title;
      }
      idx++;
      continue;
    }
    if (l.indent > 0) {
      addError(`Line ${l.lineNo}: unexpected indentation at top level.`, l.start, l.contentEnd);
      idx++;
      continue;
    }

    const effEnd = stripInlineComment(source, l.contentStart, l.contentEnd);
    const effText = source.slice(l.contentStart, effEnd);
    let m: RegExpMatchArray | null;

    if ((m = effText.match(/^tier\s*:\s*(\S+)$/i))) {
      checkTopOrder(0, "tier:", l.contentStart, effEnd, l.lineNo);
      const val = m[1].toLowerCase();
      if (val === "component" || val === "build") {
        doc.tier = val as Tier;
      } else if (val === "module") {
        doc.tier = "component";
        addWarning(
          `Line ${l.lineNo}: modules are components now, so use "tier: component".`,
          l.contentStart,
          effEnd,
        );
      } else {
        addError(`Line ${l.lineNo}: tier must be "component" or "build".`, l.contentStart, effEnd);
      }
      idx++;
    } else if ((m = effText.match(/^variant\s*:\s*(.+)$/i))) {
      checkTopOrder(0, "variant:", l.contentStart, effEnd, l.lineNo);
      doc.variant = m[1].trim();
      idx++;
    } else if ((m = effText.match(/^tags\s*:\s*(.+)$/i))) {
      checkTopOrder(0, "tags:", l.contentStart, effEnd, l.lineNo);
      const parts = m[1]
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const spaced = parts.find((tag) => /\s/.test(tag));
      if (spaced)
        addError(
          `Line ${l.lineNo}: a tag has no spaces, so write "${spaced.replace(/\s+/g, "-")}".`,
          l.contentStart,
          effEnd,
        );
      doc.tags.push(...parts);
      idx++;
    } else if ((m = effText.match(/^(category|layout|author)\s*:\s*(.+)$/i))) {
      const name = m[1].toLowerCase() as Attribute;
      checkTopOrder(0, `${name}:`, l.contentStart, effEnd, l.lineNo);
      const values = readAttribute(name, m[2]);
      if (name === "layout" && !LAYOUTS.includes(values[0])) {
        addError(
          `Line ${l.lineNo}: layout must be "vertical", "horizontal", or "3d".`,
          l.contentStart,
          effEnd,
        );
      } else if (name === "category" && values[0].includes(",")) {
        addError(
          `Line ${l.lineNo}: a schematic has one category. Use "tags:" for the rest.`,
          l.contentStart,
          effEnd,
        );
      } else {
        doc.attributes[name] = values;
      }
      idx++;
    } else if (/^complexity\s*:/i.test(effText)) {
      checkTopOrder(0, "complexity:", l.contentStart, effEnd, l.lineNo);
      addWarning(
        `Line ${l.lineNo}: complexity is no longer used, so this line can go.`,
        l.contentStart,
        effEnd,
      );
      idx++;
    } else if ((m = l.text.match(/^description\s*:(.*)$/i))) {
      checkTopOrder(0.5, "description:", l.contentStart, effEnd, l.lineNo);
      idx = parseDescription(idx, m[1].trim());
    } else if (/^imports\s*:$/i.test(effText)) {
      checkTopOrder(1, "imports:", l.contentStart, effEnd, l.lineNo);
      idx = parseImportsSection(idx);
    } else if (/^params\s*:$/i.test(effText)) {
      checkTopOrder(2, "params:", l.contentStart, effEnd, l.lineNo);
      idx = parseParamsSection(idx);
    } else if (/^derived\s*:$/i.test(effText)) {
      checkTopOrder(3, "derived:", l.contentStart, effEnd, l.lineNo);
      idx = parseDerivedSection(idx);
    } else if (/^legend\s*:$/i.test(effText)) {
      checkTopOrder(4, "legend:", l.contentStart, effEnd, l.lineNo);
      idx = parseLegendSection(idx);
    } else if (/^notes\s*:$/i.test(effText)) {
      checkTopOrder(7, "notes:", l.contentStart, effEnd, l.lineNo);
      idx = parseNotesSection(idx);
    } else if (/^slice(?:\s|:|\{|$)/.test(effText)) {
      checkTopOrder(5, "slice", l.contentStart, effEnd, l.lineNo);
      const res = parseSliceBlock(idx);
      if (res.node.name) checkPartName(res.node.name, res.node.nameSpan!);
      doc.slices.push(res.node);
      idx = res.nextIdx;
    } else if (SHAPE.test(effText)) {
      checkTopOrder(5, "shape", l.contentStart, effEnd, l.lineNo);
      const { node, nextIdx } = parseShapeBlock(idx);
      if (node.name) checkPartName(node.name, node.nameSpan!);
      doc.shapes.push(node);
      idx = nextIdx;
    } else if (/^subcomponent(?:\s|:|\{|$)/.test(effText)) {
      checkTopOrder(5, "subcomponent", l.contentStart, effEnd, l.lineNo);
      const header = parseBlockHeader(idx, "subcomponent", true, true);
      const bodyStart = header.nextLineIdx;
      const bodyEnd = collectBlockEnd(bodyStart, l.indent);

      const subParams: ParamDeclNode[] = [];
      const subDerived: DerivedDeclNode[] = [];
      const subLegend: LegendEntryNode[] = [];
      const subSlices: SliceNode[] = [];
      const subItems: ComposeItemNode[] = [];
      const branches: BranchNode[] = [];
      const seenLocalSlices = new Set<string>();
      // Canonical subcomponent order: params (0) -> derived (1) -> legend (2)
      // -> named slice (3) -> insert / inline slice or shape (4)
      let subMaxRank = -1;
      let subMaxSection = "";
      const checkSubOrder = (
        rank: number,
        label: string,
        start: number,
        end: number,
        lineNo: number,
      ) => {
        if (rank < subMaxRank) {
          addError(
            `Line ${lineNo}: "${label}" inside subcomponent "${header.name ?? ""}" should appear before "${subMaxSection}" (expected order: params, derived, legend, named slices, insert / inline slices and shapes / if).`,
            start,
            end,
            "section-order",
          );
        } else if (rank > subMaxRank) {
          subMaxRank = rank;
          subMaxSection = label;
        }
      };

      let si = bodyStart;
      while (si < bodyEnd) {
        const sl = lines[si];
        if (sl.blank || sl.comment) {
          si++;
          continue;
        }
        const seffEnd = stripInlineComment(source, sl.contentStart, sl.contentEnd);
        const seffText = source.slice(sl.contentStart, seffEnd);
        if (/^imports\s*:$/i.test(seffText)) {
          addError(
            `Line ${sl.lineNo}: "imports:" is only allowed at the top level.`,
            sl.contentStart,
            seffEnd,
          );
          si = collectBlockEnd(si + 1, sl.indent);
        } else if (/^params\s*:$/i.test(seffText)) {
          checkSubOrder(0, "params:", sl.contentStart, seffEnd, sl.lineNo);
          si = parseParamsSection(si, subParams);
        } else if (/^derived\s*:$/i.test(seffText)) {
          checkSubOrder(1, "derived:", sl.contentStart, seffEnd, sl.lineNo);
          si = parseDerivedSection(si, subDerived);
        } else if (/^legend\s*:$/i.test(seffText)) {
          checkSubOrder(2, "legend:", sl.contentStart, seffEnd, sl.lineNo);
          si = parseLegendSection(si, subLegend);
        } else if (/^insert(?:\s|$)/.test(seffText)) {
          checkSubOrder(4, "insert", sl.contentStart, seffEnd, sl.lineNo);
          const res = parseInsertStmt(si);
          if (res.node) subItems.push(res.node);
          si = res.nextIdx;
        } else if (/^slice(?:\s|:|\{|$)/.test(seffText)) {
          const res = parseSliceBlock(si);
          if (res.node.name) {
            checkSubOrder(3, `slice "${res.node.name}"`, sl.contentStart, seffEnd, sl.lineNo);
            if (seenLocalSlices.has(res.node.name)) {
              addError(
                `Line ${sl.lineNo}: slice "${res.node.name}" is already defined in this subcomponent.`,
                res.node.nameSpan!.start,
                res.node.nameSpan!.end,
              );
            }
            seenLocalSlices.add(res.node.name);
            subSlices.push(res.node);
          } else {
            checkSubOrder(4, "slice", sl.contentStart, seffEnd, sl.lineNo);
            subItems.push(res.node);
          }
          si = res.nextIdx;
        } else if (SHAPE.test(seffText)) {
          checkSubOrder(4, "shape", sl.contentStart, seffEnd, sl.lineNo);
          const res = parseInlineShape(si);
          subItems.push(res.node);
          si = res.nextIdx;
        } else if (BRANCH.test(seffText)) {
          checkSubOrder(4, "if", sl.contentStart, seffEnd, sl.lineNo);
          si = parseBranches(si, bodyEnd, { items: subItems, branches });
        } else {
          addError(
            `Line ${sl.lineNo}: expected "params:", "derived:", "legend:", "slice", "shape", "insert", or "if" inside subcomponent.`,
            sl.contentStart,
            sl.contentEnd,
          );
          si++;
        }
      }

      if (header.ok && header.name) {
        checkPartName(header.name, header.nameSpan!);
        const lastEnd =
          bodyEnd > bodyStart ? lines[bodyEnd - 1].contentEnd : header.headerEndOffset;
        const sub: SubcomponentNode = {
          kind: "subcomponent",
          name: header.name,
          nameSpan: header.nameSpan!,
          options: header.options,
          ...(subParams.length ? { params: subParams } : {}),
          ...(subDerived.length ? { derived: subDerived } : {}),
          ...(subLegend.length ? { legend: subLegend } : {}),
          ...(subSlices.length ? { slices: subSlices } : {}),
          items: subItems,
          ...(branches.length ? { branches } : {}),
          span: sourceMap.spanAt(l.contentStart, lastEnd),
        };
        doc.subcomponents.push(sub);
      }
      idx = bodyEnd;
    } else if (/^build(?:\s|:|\{|$)/.test(effText)) {
      checkTopOrder(6, "build:", l.contentStart, effEnd, l.lineNo);
      if (doc.build) {
        addError(
          `Line ${l.lineNo}: only one build: block is allowed per schematic.`,
          l.contentStart,
          effEnd,
        );
      }
      const header = parseBlockHeader(idx, "build", false, false);
      const bodyStart = header.nextLineIdx;
      const bodyEnd = collectBlockEnd(bodyStart, l.indent);
      const items: ComposeItemNode[] = [];
      const branches: BranchNode[] = [];
      parseComposeBody(bodyStart, bodyEnd, { items, branches });
      const lastEnd = bodyEnd > bodyStart ? lines[bodyEnd - 1].contentEnd : header.headerEndOffset;
      const build: BuildNode = {
        kind: "build",
        options: header.options,
        items,
        ...(branches.length ? { branches } : {}),
        span: sourceMap.spanAt(l.contentStart, lastEnd),
      };
      if (!doc.build) doc.build = build;
      idx = bodyEnd;
    } else {
      addError(
        `Line ${l.lineNo}: unexpected top-level directive "${effText}".`,
        l.contentStart,
        effEnd,
      );
      idx++;
    }
  }

  for (const { kind, name, nameSpan, label, span } of [...doc.slices, ...doc.shapes])
    if (label)
      errors.push({
        message: `Line ${span.line}: a ${kind} is not placed here, so it needs a name to insert it by: ${kind} "${label.text}".`,
        span: label.span,
      });
    else if (!name && !nameSpan)
      errors.push({
        message: `Line ${span.line}: a ${kind} without a name goes in build:, as it can only be placed right there.`,
        span,
      });
  for (const sub of doc.subcomponents) {
    const targets = sub.items.flatMap((item) => (item.kind === "insert" ? item.target : []));
    // Another expression can turn out to be any of them.
    const isKnown = (target: ExprNode) =>
      target.kind === "string" ||
      target.kind === "cell" ||
      (target.kind === "ident" &&
        [
          ...doc.imports.map(({ alias }) => alias),
          ...[...doc.legend, ...(sub.legend ?? [])].map(({ symbol }) => symbol),
        ].includes(target.name));
    if (!targets.every(isKnown)) continue;
    for (const { name, nameSpan } of sub.slices ?? [])
      if (!targets.some((target) => target.kind === "string" && target.value === name))
        warnings.push({
          message: `Line ${nameSpan!.line}: "${name}" is never inserted. Write slice as "${name}" to place it here.`,
          span: nameSpan!,
        });
  }
  for (const shape of flatless)
    if (hasBlocks(shape, doc.shapes)) errors.push({ message: needsPlane(shape), span: shape.span });

  // A name may shadow one from an enclosing scope, but not repeat within its own.
  const checkNames = (decls: Array<{ name: string; span: Span }>) => {
    const first = new Map<string, Span>();
    for (const { name, span } of [...decls].sort((a, b) => a.span.start - b.span.start)) {
      const earlier = first.get(name);
      if (earlier) {
        errors.push({
          message: `Line ${span.line}: "${name}" is already declared in this scope (line ${earlier.line}).`,
          span,
        });
      } else {
        first.set(name, span);
      }
    }
  };
  const asNames = (
    params: ParamDeclNode[] = [],
    derived: DerivedDeclNode[] = [],
  ): Array<{ name: string; span: Span }> => [
    ...params.map((p) => ({ name: p.name, span: p.nameSpan })),
    ...derived.map((d) => ({ name: d.name, span: d.nameSpan })),
  ];
  const asSymbols = (legend: LegendEntryNode[] = []) =>
    legend.map((l) => ({ name: l.symbol, span: l.symbolSpan }));

  // Shadowing a global block ID is allowed, EXCEPT after that bare block name was already read
  // earlier in the same scope (which would make the same name mean two different things in one scope).
  const checkTakenBlockNames = (
    params: ParamDeclNode[] = [],
    derived: DerivedDeclNode[] = [],
    outer = new Set<string>(),
  ) => {
    const uses: Array<{ name: string; span: Span }> = [];
    const collect = (node: unknown) => {
      if (!node || typeof node !== "object") return;
      const expr = node as Partial<ExprNode>;
      if (expr.kind === "ident") uses.push({ name: expr.name!, span: expr.span! });
      else Object.values(node).forEach(collect);
    };
    params.forEach((p) => collect([p.defaultValue, p.options]));
    derived.forEach((d) => collect(d.expr));
    uses.sort((a, b) => a.span.start - b.span.start);

    for (const { name, nameSpan } of [...params, ...derived]) {
      // A name the document declares was never read as the block inside a subcomponent.
      if (outer.has(name) || !opts.isBlock?.(BLOCK_ALIASES[name] ?? name)) continue;
      const use = uses.find((u) => u.name === name && u.span.start < nameSpan.start);
      if (!use) continue;
      errors.push({
        message: `Line ${nameSpan.line}: "${name}" was already used as a block on line ${use.span.line}. Use "global.${name}" there or rename this variable.`,
        span: nameSpan,
      });
    }
  };
  checkTakenBlockNames(doc.params, doc.derived);
  const rootNames = new Set([...doc.params, ...doc.derived].map((d) => d.name));
  const inlineShapes = [doc.build, ...doc.subcomponents].flatMap((of) =>
    (of?.items ?? []).filter((item) => item.kind === "shape"),
  );
  const scopes = [...doc.subcomponents, ...doc.shapes, ...inlineShapes];
  for (const { params, derived } of scopes) checkTakenBlockNames(params, derived, rootNames);

  checkNames([
    ...doc.imports.map((i) => ({ name: i.alias, span: i.aliasSpan })),
    ...asNames(doc.params, doc.derived),
  ]);
  checkNames(asSymbols(doc.legend));

  /** A symbol cannot take the name of something else, except for a block that stands for itself. */
  const checkSymbols = (legend: LegendEntryNode[] = [], names: Map<string, string>) => {
    for (const { symbol, symbolSpan, blockId } of legend) {
      const id = BLOCK_ALIASES[symbol] ?? symbol;
      const is =
        names.get(symbol) ?? (opts.isBlock?.(id) && id !== blockId ? "a block" : undefined);
      if (!is) continue;
      errors.push({
        message: `Line ${symbolSpan.line}: "${symbol}" is already the name of ${is}, so the legend needs another symbol.`,
        span: symbolSpan,
      });
    }
  };
  const namesOf = ({
    params = [],
    derived = [],
  }: Partial<Pick<SubcomponentNode, "params" | "derived">>) => [
    ...params.map((p) => [p.name, "a param"] as const),
    ...derived.map((d) => [d.name, "a derived value"] as const),
  ];
  const documentNames = new Map<string, string>([
    ...doc.imports.map((i) => [i.alias, "an import"] as const),
    ...namesOf(doc),
  ]);
  checkSymbols(doc.legend, documentNames);
  const symbols = doc.legend.map((l) => [l.symbol, "a symbol of the document"] as const);
  for (const sub of doc.subcomponents)
    checkSymbols(sub.legend, new Map([...documentNames, ...symbols, ...namesOf(sub)]));
  for (const { params, derived } of scopes) checkNames(asNames(params, derived));
  for (const sub of doc.subcomponents) checkNames(asSymbols(sub.legend));

  return doc;
}
