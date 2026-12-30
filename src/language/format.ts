import type { SliceNode } from "./ast";
import { parseDocument, stripInlineComment } from "./parser";

interface TextEdit {
  start: number;
  end: number;
  replacement: string;
}

/**
 * Surgically aligns all pipe-delimited `slice` grids and `legend:` entries in a v2 schematic,
 * preserving all comments, blank lines, expressions, and indentation untouched.
 */
export function formatDocument(source: string): string {
  const doc = parseDocument(source);
  const edits: TextEdit[] = [];

  // 1. Align `legend:` entries (`H  = hopper`) at root and inside subcomponents
  const alignLegend = (entries: typeof doc.legend) => {
    if (entries.length === 0) return;
    const maxSym = Math.max(...entries.map((l) => l.symbol.length));
    for (const entry of entries) {
      edits.push({
        start: entry.span.start,
        end: entry.span.end,
        // The value is kept as written, whether a block, an alias or an expression.
        replacement: `${entry.symbol.padEnd(maxSym)} = ${source.slice(entry.blockIdSpan.start, entry.blockIdSpan.end)}`,
      });
    }
  };
  alignLegend(doc.legend);
  for (const sub of doc.subcomponents) {
    if (sub.legend) alignLegend(sub.legend);
  }

  // 2. Collect all slices (top-level + local/inline slices inside subcomponents and build)
  const slices: SliceNode[] = [...doc.slices];
  for (const sub of doc.subcomponents) {
    if (sub.slices) slices.push(...sub.slices);
    for (const item of sub.items) {
      if (item.kind === "slice") slices.push(item);
    }
  }
  if (doc.build) {
    for (const item of doc.build.items) {
      if (item.kind === "slice") slices.push(item);
    }
  }

  // 3. Align every slice's pipe-table columns uniformly across all its layers.
  for (const slice of slices) {
    const allRows = slice.layers.flat();
    if (allRows.length === 0) continue;
    const colCount = Math.max(...allRows.map((row) => row.cells.length));
    const colWidths = Array.from({ length: colCount }, () => 1);

    const renderedRows = allRows.map((row) => {
      const cells = Array.from({ length: colCount }, (_, c) => {
        const cell = row.cells[c];
        if (!cell || cell.raw === ".") return ".";
        return cell.notes.length ? `${cell.raw} ${cell.notes.join(" ")}` : cell.raw;
      });
      cells.forEach((text, c) => {
        if (text.length > colWidths[c]) colWidths[c] = text.length;
      });
      return { row, cells };
    });

    for (const { row, cells } of renderedRows) {
      const aligned = "| " + cells.map((t, c) => t.padEnd(colWidths[c])).join(" | ") + " |";
      edits.push({
        start: row.span.start,
        end: row.span.end,
        replacement: aligned,
      });
    }
  }

  // Apply edits back-to-front so offsets never drift.
  edits.sort((a, b) => b.start - a.start);
  let out = source;
  for (const edit of edits) {
    out = out.slice(0, edit.start) + edit.replacement + out.slice(edit.end);
  }
  return out;
}

interface SectionChunk {
  rank: number;
  order: number;
  lines: string[];
}

/** A line without its trailing comment, which plays no part in what kind of section it opens. */
const code = (line: string) => line.slice(0, stripInlineComment(line, 0, line.length));

/** Ends a run of comments that no section follows, dropping the blank lines after it. */
function withoutTrailingBlanks(lines: string[]): string[] {
  let end = lines.length;
  while (end > 0 && !lines[end - 1]!.trim()) end--;
  return lines.slice(0, end);
}

function classifyTopLevel(line: string): number {
  const trimmed = code(line);
  if (/^(?:tier|variant|category|layout|author|tags)\s*:/i.test(trimmed)) return 0;
  if (/^description\s*:/i.test(trimmed)) return 0.5;
  if (/^imports\s*:$/i.test(trimmed)) return 1;
  if (/^params\s*:$/i.test(trimmed)) return 2;
  if (/^derived\s*:$/i.test(trimmed)) return 3;
  if (/^legend\s*:$/i.test(trimmed)) return 4;
  if (/^(?:slice|shape|subcomponent)(?:\s|:|\{|$)/i.test(trimmed)) return 5;
  if (/^build(?:\s|:|\{|$)/i.test(trimmed)) return 6;
  if (/^notes\s*:$/i.test(trimmed)) return 7;
  return 99;
}

function classifySubcomponentItem(line: string): number {
  const trimmed = code(line);
  if (/^params\s*:$/i.test(trimmed)) return 0;
  if (/^derived\s*:$/i.test(trimmed)) return 1;
  if (/^legend\s*:$/i.test(trimmed)) return 2;
  if (/^slice\s+"[^"]+"/i.test(trimmed)) return 3;
  if (/^(?:if|else-if|else)(?![\w-])/i.test(trimmed)) return 4;
  if (/^(?:insert(?:\s|$)|(?:slice|shape)(?:\s|:|\{|$))/i.test(trimmed)) return 4;
  if (/^(?:draw|punch)(?:\s|"|$)/i.test(trimmed)) return 4;
  return 99;
}

function lineIndent(line: string): number {
  let i = 0;
  while (i < line.length && (line[i] === " " || line[i] === "\t")) i++;
  return i;
}

/** Collects an indented block starting at `start` (at indentation `baseIndent`). */
function collectIndentedChunkEnd(lines: string[], start: number, baseIndent: number): number {
  let j = start + 1;
  let lastContent = start;
  while (j < lines.length) {
    const trimmed = lines[j]!.trim();
    if (!trimmed) {
      j++;
      continue;
    }
    const indent = lineIndent(lines[j]!);
    // A closing bracket ends what the lines before it began, even as far out as those started.
    if (indent < baseIndent || (indent === baseIndent && !/^[}\])]/.test(trimmed))) break;
    lastContent = j;
    j++;
  }
  return lastContent + 1;
}

/** Reorders indented sections inside a `subcomponent` or `shape` block into canonical order. */
function reorderSubcomponentLines(lines: string[]): string[] {
  const header = lines[0]!;
  const body = lines.slice(1);
  // Find minimum non-blank indentation inside the subcomponent body.
  let itemIndent = Infinity;
  for (const l of body) {
    if (l.trim()) itemIndent = Math.min(itemIndent, lineIndent(l));
  }
  if (!Number.isFinite(itemIndent)) return lines;

  const chunks: SectionChunk[] = [];
  let pendingComments: string[] = [];
  let i = 0;
  while (i < body.length) {
    const line = body[i]!;
    const trimmed = line.trim();
    if (!trimmed) {
      // A comment belongs to the section after it, even across blank lines.
      if (pendingComments.length > 0) pendingComments.push("");
      i++;
      continue;
    }
    if (trimmed.startsWith("#")) {
      pendingComments.push(line);
      i++;
      continue;
    }
    const indent = lineIndent(line);
    const end = collectIndentedChunkEnd(body, i, indent);
    const blockLines = [...pendingComments, ...body.slice(i, end)];
    pendingComments = [];
    chunks.push({
      rank: classifySubcomponentItem(trimmed),
      order: chunks.length,
      lines: blockLines,
    });
    i = end;
  }
  if (pendingComments.length > 0) {
    chunks.push({ rank: 99, order: chunks.length, lines: withoutTrailingBlanks(pendingComments) });
  }

  chunks.sort((a, b) => a.rank - b.rank || a.order - b.order);
  const out: string[] = [header];
  for (let c = 0; c < chunks.length; c++) {
    const cur = chunks[c]!;
    if (c > 0 && cur.rank !== chunks[c - 1]!.rank) {
      out.push("");
    } else if (c > 0 && cur.rank === 3) {
      out.push("");
    }
    out.push(...cur.lines);
  }
  return out;
}

/**
 * Reorders top-level sections and subcomponent-internal sections into canonical top-down order:
 *   header -> description -> imports -> params -> derived -> legend -> slices/subcomponents -> build -> notes
 * Preserves relative order among interleaved slices/subcomponents, comments attached to sections,
 * and all block contents verbatim.
 */
export function reorderDocumentSections(source: string): string {
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const hadTrailingNewline = source.endsWith("\n");
  const rawLines = source.replace(/\r\n/g, "\n").split("\n");
  if (hadTrailingNewline && rawLines[rawLines.length - 1] === "") rawLines.pop();

  const chunks: SectionChunk[] = [];
  let pendingComments: string[] = [];
  let seenFirstDirective = false;
  let i = 0;

  while (i < rawLines.length) {
    const line = rawLines[i]!;
    const trimmed = line.trim();
    if (!trimmed) {
      // The comments that open the file are its header. Any others belong to the section after
      // them, even across blank lines.
      if (pendingComments.length > 0) {
        if (!seenFirstDirective && chunks.length === 0) {
          chunks.push({ rank: 0, order: 0, lines: pendingComments });
          pendingComments = [];
        } else {
          pendingComments.push("");
        }
      }
      i++;
      continue;
    }
    if (trimmed.startsWith("#") && lineIndent(line) === 0) {
      pendingComments.push(line);
      i++;
      continue;
    }
    seenFirstDirective = true;
    const rank = classifyTopLevel(trimmed);
    const end = rank === 0 ? i + 1 : collectIndentedChunkEnd(rawLines, i, 0);
    let blockLines = rawLines.slice(i, end);
    if (/^(?:subcomponent|shape)(?:\s|:|\{|$)/i.test(trimmed)) {
      blockLines = reorderSubcomponentLines(blockLines);
    }
    // Keep leading `# Title` comment as its own rank-0 header chunk when followed by a non-header section.
    if (pendingComments.length > 0 && rank !== 0 && chunks.length === 0) {
      chunks.push({ rank: 0, order: chunks.length, lines: pendingComments });
      pendingComments = [];
    }
    chunks.push({
      rank,
      order: chunks.length,
      lines: [...pendingComments, ...blockLines],
    });
    pendingComments = [];
    i = end;
  }
  if (pendingComments.length > 0) {
    chunks.push({ rank: 99, order: chunks.length, lines: withoutTrailingBlanks(pendingComments) });
  }

  chunks.sort((a, b) => a.rank - b.rank || a.order - b.order);

  const out: string[] = [];
  for (let c = 0; c < chunks.length; c++) {
    const cur = chunks[c]!;
    if (c > 0) {
      const prev = chunks[c - 1]!;
      // Keep header directives compact (`# Title` + `tier:` + `tags:`), separate sections with a blank line.
      if (!(prev.rank === 0 && cur.rank === 0)) {
        out.push("");
      }
    }
    out.push(...cur.lines);
  }
  return out.join(eol) + (hadTrailingNewline ? eol : "");
}
