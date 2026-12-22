import type { SliceNode } from "./ast";
import { parseDocument } from "./parser";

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

  // 1. Align `legend:` entries (`H  = hopper`)
  if (doc.legend.length > 0) {
    const maxSym = Math.max(...doc.legend.map((l) => l.symbol.length));
    for (const entry of doc.legend) {
      edits.push({
        start: entry.span.start,
        end: entry.span.end,
        replacement: `${entry.symbol.padEnd(maxSym)} = ${entry.blockId}`,
      });
    }
  }

  // 2. Collect all slices (top-level + inline slices inside subcomponents and build)
  const slices: SliceNode[] = [...doc.slices];
  for (const sub of doc.subcomponents) {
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
