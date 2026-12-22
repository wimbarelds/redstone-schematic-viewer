import type { DocumentNode, InsertNode, ObjectEntryNode, OptionsBagNode } from "./ast";

function lineStartAt(source: string, offset: number): number {
  const nl = source.lastIndexOf("\n", Math.max(0, offset - 1));
  return nl === -1 ? 0 : nl + 1;
}

function lineEndAt(source: string, offset: number): number {
  const nl = source.indexOf("\n", offset);
  return nl === -1 ? source.length : nl + 1;
}

function splice(source: string, start: number, end: number, replacement: string): string {
  return source.slice(0, start) + replacement + source.slice(end);
}

/** Formats an options bag's entries while preserving untouched value text verbatim. */
function rebuildOptionsBag(entries: Array<{ key: string; valueText: string }>): string {
  if (entries.length === 0) return "";
  return "{ " + entries.map((e) => `${e.key}: ${e.valueText}`).join(", ") + " }";
}

function editObjectEntries(
  source: string,
  bag: OptionsBagNode,
  key: string,
  valueText: string | null,
): string {
  const existing = bag.entries.find((e) => e.key === key);

  // Fast surgical path: replace only the value span in-place (preserves multiline layout & comments!).
  if (existing && valueText !== null) {
    return splice(source, existing.value.span.start, existing.value.span.end, valueText);
  }

  // Remove or append while keeping existing entries' raw source text intact.
  const kept = bag.entries
    .filter((e) => e.key !== key)
    .map((e) => ({
      key: e.key,
      valueText: source.slice(e.value.span.start, e.value.span.end),
    }));
  if (valueText !== null) kept.push({ key, valueText });

  if (kept.length === 0) {
    // Strip the whole options bag + preceding spaces on the same line.
    let start = bag.span.start;
    while (start > 0 && (source[start - 1] === " " || source[start - 1] === "\t")) start--;
    return splice(source, start, bag.span.end, "");
  }

  const multiline = source.slice(bag.span.start, bag.span.end).includes("\n");
  if (multiline) {
    const firstEntryIndent =
      bag.entries.length > 0
        ? bag.entries[0].span.start - lineStartAt(source, bag.entries[0].span.start)
        : 4;
    const baseIndent = Math.max(0, firstEntryIndent - 2);
    const pad = " ".repeat(firstEntryIndent);
    const body = kept.map((e) => `${pad}${e.key}: ${e.valueText}`).join(",\n");
    return splice(source, bag.span.start, bag.span.end, `{\n${body}\n${" ".repeat(baseIndent)}}`);
  }

  return splice(source, bag.span.start, bag.span.end, rebuildOptionsBag(kept));
}

/**
 * Surgically sets, updates, or deletes (`valueText === null`) an option on an `insert` statement.
 */
export function setInsertOption(
  source: string,
  insertNode: InsertNode,
  key: string,
  valueText: string | null,
): string {
  if (!insertNode.options) {
    if (valueText === null) return source;
    return splice(source, insertNode.span.end, insertNode.span.end, ` { ${key}: ${valueText} }`);
  }
  return editObjectEntries(source, insertNode.options, key, valueText);
}

/**
 * Surgically sets, updates, or deletes a single parameter inside `params: { ... }` on an `insert`.
 */
export function setInsertParam(
  source: string,
  insertNode: InsertNode,
  paramName: string,
  valueText: string | null,
): string {
  const paramsEntry = insertNode.options?.entries.find((e) => e.key === "params");
  if (paramsEntry && paramsEntry.value.kind === "object") {
    const innerEntries: ObjectEntryNode[] = paramsEntry.value.entries;
    const existing = innerEntries.find((e) => e.key === paramName);
    if (existing && valueText !== null) {
      return splice(source, existing.value.span.start, existing.value.span.end, valueText);
    }
    const kept = innerEntries
      .filter((e) => e.key !== paramName)
      .map((e) => ({
        key: e.key,
        valueText: source.slice(e.value.span.start, e.value.span.end),
      }));
    if (valueText !== null) kept.push({ key: paramName, valueText });
    if (kept.length === 0) {
      return setInsertOption(source, insertNode, "params", null);
    }
    return splice(
      source,
      paramsEntry.value.span.start,
      paramsEntry.value.span.end,
      rebuildOptionsBag(kept),
    );
  }
  if (valueText === null) return source;
  return setInsertOption(source, insertNode, "params", `{ ${paramName}: ${valueText} }`);
}

/** Deletes a `build:` item (insert or inline slice) cleanly including its line break. */
export function deleteBuildItem(source: string, itemSpan: { start: number; end: number }): string {
  const start = lineStartAt(source, itemSpan.start);
  const end = lineEndAt(source, itemSpan.end);
  return splice(source, start, end, "");
}

/** Duplicates a `build:` item right below itself. */
export function duplicateBuildItem(
  source: string,
  itemSpan: { start: number; end: number },
): string {
  const start = lineStartAt(source, itemSpan.start);
  const end = lineEndAt(source, itemSpan.end);
  const chunk = source.slice(start, end);
  const withNewline = chunk.endsWith("\n") ? chunk : chunk + "\n";
  const insertAt = end;
  const prefix = end === source.length && !source.endsWith("\n") ? "\n" : "";
  return splice(source, insertAt, insertAt, prefix + withNewline);
}

/** Swaps two adjacent items in `build:` (`delta` is -1 for up, +1 for down). */
export function moveBuildItem(
  source: string,
  doc: DocumentNode,
  index: number,
  delta: -1 | 1,
): string {
  if (!doc.build) return source;
  const targetIndex = index + delta;
  if (targetIndex < 0 || targetIndex >= doc.build.items.length) return source;

  const firstIdx = Math.min(index, targetIndex);
  const secondIdx = Math.max(index, targetIndex);
  const a = doc.build.items[firstIdx];
  const b = doc.build.items[secondIdx];

  const aStart = lineStartAt(source, a.span.start);
  const aEnd = lineEndAt(source, a.span.end);
  const bStart = lineStartAt(source, b.span.start);
  const bEnd = lineEndAt(source, b.span.end);

  const aText = source.slice(aStart, aEnd);
  const between = source.slice(aEnd, bStart);
  const bText = source.slice(bStart, bEnd);
  const bNorm = bText.endsWith("\n") ? bText : bText + "\n";
  const aNorm = bText.endsWith("\n") ? aText : aText.replace(/\n$/, "");

  return splice(source, aStart, bEnd, bNorm + between + aNorm);
}

export interface AddInsertRequest {
  /** Library path (e.g. "components/etho-hopper-clock"), local slice name, or block ID ("smooth_stone"). */
  target: string;
  /** When true, bind a short `use:` alias for the library path instead of quoting the full path inline. */
  isLibraryPath?: boolean;
  /** Optional initial options text, e.g. `{ at: [0, 0, 0] }`. */
  optionsText?: string;
}

function suggestAlias(path: string, used: Set<string>): string {
  const segs = path.split("/");
  const base =
    (segs.at(-1) ?? "part")
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "part";
  const safe = /^[a-z_]/.test(base) ? base : `part-${base}`;
  if (!used.has(safe)) return safe;
  for (let i = 2; ; i++) {
    const candidate = `${safe}-${i}`;
    if (!used.has(candidate)) return candidate;
  }
}

/**
 * Adds a new `insert` statement to `build:`.
 * - Reuses or creates a `use:` alias when inserting a library schematic.
 * - Automatically converts a single unnamed `slice:` schematic into a named `slice` + `build:`.
 */
export function addInsertToDocument(
  source: string,
  doc: DocumentNode,
  req: AddInsertRequest,
): string {
  let out = source;
  let targetRef = `"${req.target}"`;

  // 1. Ensure `use:` alias for library paths
  if (req.isLibraryPath) {
    const existing = doc.uses.find((u) => u.path === req.target);
    if (existing) {
      targetRef = existing.alias;
    } else {
      const usedAliases = new Set([
        ...doc.uses.map((u) => u.alias),
        ...doc.params.map((p) => p.name),
        ...doc.derived.map((d) => d.name),
      ]);
      const alias = suggestAlias(req.target, usedAliases);
      targetRef = alias;

      if (doc.uses.length > 0) {
        const lastUse = doc.uses[doc.uses.length - 1];
        const insertAt = lineEndAt(out, lastUse.span.end);
        const nl = insertAt === out.length && !out.endsWith("\n") ? "\n" : "";
        out = splice(out, insertAt, insertAt, `${nl}  ${alias} = "${req.target}"\n`);
      } else {
        // Insert a new `use:` block before legend, first slice, or build.
        const anchor =
          doc.legend[0]?.span.start ??
          doc.slices[0]?.span.start ??
          doc.subcomponents[0]?.span.start ??
          doc.build?.span.start;
        if (anchor !== undefined) {
          // Find the header line of that section if it's legend.
          let pos = lineStartAt(out, anchor);
          if (doc.legend[0]?.span.start === anchor) {
            const legendHeader = out.lastIndexOf("legend:", pos);
            if (legendHeader !== -1) pos = lineStartAt(out, legendHeader);
          }
          out = splice(out, pos, pos, `use:\n  ${alias} = "${req.target}"\n\n`);
        } else {
          const sep =
            out.trim().length === 0
              ? ""
              : out.endsWith("\n\n")
                ? ""
                : out.endsWith("\n")
                  ? "\n"
                  : "\n\n";
          out = out + `${sep}use:\n  ${alias} = "${req.target}"\n`;
        }
      }
    }
  }

  const insertLine = `  insert ${targetRef}${req.optionsText ? " " + req.optionsText : ""}\n`;

  // 2. Append to existing `build:` (note: if we spliced `use:` earlier, re-find `build:` safely via delta).
  const delta = out.length - source.length;
  if (doc.build) {
    const end = lineEndAt(out, doc.build.span.end + delta);
    const prefix = end === out.length && !out.endsWith("\n") ? "\n" : "";
    return splice(out, end, end, prefix + insertLine);
  }

  // 3. Upgrade a single-slice schematic into named slice + `build:` so the existing slice isn't lost!
  let existingSliceRef: string | null = null;
  if (doc.slices.length === 1) {
    const s = doc.slices[0];
    if (s.name) {
      existingSliceRef = s.name;
    } else {
      existingSliceRef = "main";
      // Insert `"main"` right after `slice` keyword.
      const sliceKeywordEnd = s.span.start + delta + "slice".length;
      out = splice(out, sliceKeywordEnd, sliceKeywordEnd, ' "main"');
    }
  }

  // Place `build:` before `notes:` if notes exist, otherwise at EOF.
  const buildBlock =
    `build:\n` +
    (existingSliceRef ? `  insert "${existingSliceRef}" { at: [0, 0, 0] }\n` : "") +
    insertLine;

  if (doc.notes.length > 0) {
    const notesIdx = out.indexOf("\nnotes:");
    if (notesIdx !== -1) {
      return splice(out, notesIdx + 1, notesIdx + 1, `${buildBlock}\n`);
    }
  }

  const sep =
    out.trim().length === 0 ? "" : out.endsWith("\n\n") ? "" : out.endsWith("\n") ? "\n" : "\n\n";
  return out + sep + buildBlock;
}

function readLiteralVec3(bag: OptionsBagNode | undefined): [number, number, number] | null {
  const node = bag?.entries.find((e) => e.key === "at")?.value;
  if (!node) return [0, 0, 0];
  if (node.kind !== "array" || node.elements.length !== 3) return null;
  const nums: number[] = [];
  for (const el of node.elements) {
    if (el.kind === "number") nums.push(el.value);
    else if (el.kind === "unary" && el.op === "-" && el.operand.kind === "number") {
      nums.push(-el.operand.value);
    } else return null;
  }
  return [nums[0], nums[1], nums[2]];
}

/**
 * Shifts multiple `insert` nodes' `at:` coordinates by `[dx, dy, dz]` in a single pass.
 * Inserts with non-literal formula `at:` expressions are left untouched and counted in `skipped`.
 */
export function nudgeInserts(
  source: string,
  inserts: InsertNode[],
  delta: [number, number, number],
): { text: string; skipped: number } {
  const [dx, dy, dz] = delta;
  const sorted = [...inserts].sort((a, b) => b.span.start - a.span.start);
  let out = source;
  let skipped = 0;
  for (const ins of sorted) {
    const pos = readLiteralVec3(ins.options);
    if (!pos) {
      skipped++;
      continue;
    }
    const next: [number, number, number] = [pos[0] + dx, pos[1] + dy, pos[2] + dz];
    out = setInsertOption(out, ins, "at", `[${next[0]}, ${next[1]}, ${next[2]}]`);
  }
  return { text: out, skipped };
}

/** Deletes multiple `build:` items cleanly in descending offset order. */
export function deleteBuildItems(
  source: string,
  spans: Array<{ start: number; end: number }>,
): string {
  const sorted = [...spans].sort((a, b) => b.start - a.start);
  let out = source;
  for (const span of sorted) {
    out = deleteBuildItem(out, span);
  }
  return out;
}

/**
 * Duplicates multiple `build:` items right after the last selected item, preserving order.
 * Returns the updated source and the new `build:` item indices of the duplicated copies.
 */
export function duplicateBuildItems(
  source: string,
  doc: DocumentNode,
  indices: number[],
): { text: string; newIndices: number[] } {
  if (!doc.build || indices.length === 0) return { text: source, newIndices: [] };
  const sorted = [...new Set(indices)]
    .filter((i) => i >= 0 && i < doc.build!.items.length)
    .sort((a, b) => a - b);
  if (sorted.length === 0) return { text: source, newIndices: [] };

  const chunks = sorted.map((idx) => {
    const item = doc.build!.items[idx];
    const start = lineStartAt(source, item.span.start);
    const end = lineEndAt(source, item.span.end);
    const raw = source.slice(start, end);
    return raw.endsWith("\n") ? raw : raw + "\n";
  });

  const lastIdx = sorted[sorted.length - 1];
  const lastItem = doc.build.items[lastIdx];
  const insertAt = lineEndAt(source, lastItem.span.end);
  const prefix = insertAt === source.length && !source.endsWith("\n") ? "\n" : "";
  const text = splice(source, insertAt, insertAt, prefix + chunks.join(""));
  const newIndices = sorted.map((_, k) => lastIdx + 1 + k);
  return { text, newIndices };
}

export function suggestSubcomponentName(doc: DocumentNode, base = "group"): string {
  const used = new Set([
    ...doc.slices.map((s) => s.name).filter((n): n is string => Boolean(n)),
    ...doc.subcomponents.map((s) => s.name),
  ]);
  const clean = base.trim() || "group";
  if (!used.has(clean)) return clean;
  for (let i = 1; ; i++) {
    const candidate = `${clean}-${i}`;
    if (!used.has(candidate)) return candidate;
  }
}

/**
 * Extracts selected `build:` items into a new `subcomponent "<name>":` above `build:`
 * (normalizing their relative `at:` coordinates when all are literals) and replaces them
 * with a single `insert "<name>" { at: [minX, minY, minZ] }`.
 */
export function groupBuildItemsIntoSubcomponent(
  source: string,
  doc: DocumentNode,
  indices: number[],
  requestedName?: string,
): { text: string; groupIndex: number; groupName: string } | null {
  if (!doc.build || indices.length < 2) return null;
  const sorted = [...new Set(indices)]
    .filter((i) => i >= 0 && i < doc.build!.items.length)
    .sort((a, b) => a - b);
  if (sorted.length < 2) return null;

  const groupName = suggestSubcomponentName(doc, requestedName || "group");
  const selectedItems = sorted.map((idx) => doc.build!.items[idx]);

  const literalPositions: Array<[number, number, number] | null> = selectedItems.map((item) =>
    item.kind === "insert" ? readLiteralVec3(item.options) : null,
  );
  const allLiteral = literalPositions.every((p): p is [number, number, number] => p !== null);

  let origin: [number, number, number] = [0, 0, 0];
  if (allLiteral) {
    const pts = literalPositions as Array<[number, number, number]>;
    origin = [
      Math.min(...pts.map((p) => p[0])),
      Math.min(...pts.map((p) => p[1])),
      Math.min(...pts.map((p) => p[2])),
    ];
  }

  const subLines = selectedItems.map((item, k) => {
    const lineStart = lineStartAt(source, item.span.start);
    const lineEnd = lineEndAt(source, item.span.end);
    let text = source.slice(lineStart, lineEnd);
    if (allLiteral && item.kind === "insert") {
      const pos = literalPositions[k]!;
      const rel: [number, number, number] = [
        pos[0] - origin[0],
        pos[1] - origin[1],
        pos[2] - origin[2],
      ];
      const shift = -lineStart;
      const shiftSpan = (s: { start: number; end: number; line: number; col: number }) => ({
        ...s,
        start: s.start + shift,
        end: s.end + shift,
      });
      const localInsert: InsertNode = {
        ...item,
        span: shiftSpan(item.span),
        options: item.options
          ? {
              span: shiftSpan(item.options.span),
              entries: item.options.entries.map((e) => ({
                ...e,
                span: shiftSpan(e.span),
                keySpan: shiftSpan(e.keySpan),
                value: { ...e.value, span: shiftSpan(e.value.span) },
              })),
            }
          : undefined,
      };
      text = setInsertOption(text, localInsert, "at", `[${rel[0]}, ${rel[1]}, ${rel[2]}]`);
    }
    return text.endsWith("\n") ? text : text + "\n";
  });

  const firstIdx = sorted[0];
  const firstItem = doc.build.items[firstIdx];
  const firstIndentLen = firstItem.span.start - lineStartAt(source, firstItem.span.start);
  const indent = " ".repeat(Math.max(2, firstIndentLen));
  const replacementLine = `${indent}insert "${groupName}" { at: [${origin[0]}, ${origin[1]}, ${origin[2]}] }\n`;

  let out = source;
  for (let i = sorted.length - 1; i >= 0; i--) {
    const item = doc.build.items[sorted[i]];
    const start = lineStartAt(out, item.span.start);
    const end = lineEndAt(out, item.span.end);
    out = splice(out, start, end, i === 0 ? replacementLine : "");
  }

  const buildHeaderStart = lineStartAt(out, doc.build.span.start);
  const subBlock = `subcomponent "${groupName}":\n${subLines.join("")}\n`;
  out = splice(out, buildHeaderStart, buildHeaderStart, subBlock);

  return { text: out, groupIndex: firstIdx, groupName };
}
