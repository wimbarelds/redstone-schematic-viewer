import {
  type BranchNode,
  type ComposeItemNode,
  type DocumentNode,
  type ExprNode,
  type InsertNode,
  type ObjectEntryNode,
  type OptionsBagNode,
  type Span,
  type SubcomponentNode,
} from "./ast";
import { composeDocument, type ComposedScene, type ComposeOptions } from "./compose";
import { parseDocument } from "./parser";

export function lineStartAt(source: string, offset: number): number {
  const nl = source.lastIndexOf("\n", Math.max(0, offset - 1));
  return nl === -1 ? 0 : nl + 1;
}

export function lineEndAt(source: string, offset: number): number {
  const nl = source.indexOf("\n", offset);
  return nl === -1 ? source.length : nl + 1;
}

export function splice(source: string, start: number, end: number, replacement: string): string {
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

/** Where the options of an item go: after an `insert`, but before the ":" of a slice or shape. */
function placeOfOptions({ kind, span, label }: ComposeItemNode): number {
  if (kind === "insert") return span.end;
  return label?.span.end ?? span.start + kind.length;
}

/**
 * Surgically sets, updates, or deletes (`valueText === null`) an option on an item: an `insert`, or a slice or shape
 * that is written in place.
 */
export function setInsertOption(
  source: string,
  item: ComposeItemNode,
  key: string,
  valueText: string | null,
): string {
  if (!item.options) {
    if (valueText === null) return source;
    const at = placeOfOptions(item);
    return splice(source, at, at, ` { ${key}: ${valueText} }`);
  }
  return editObjectEntries(source, item.options, key, valueText);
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

/**
 * Deletes items of the build and the subcomponents, with the branches of an `if` that have nothing left in them.
 * One that others come after stays, as those count on its condition.
 */
export function deleteItems(source: string, doc: DocumentNode, items: ComposeItemNode[]): string {
  const gone = new Set<ComposeItemNode | BranchNode>(items);
  for (const { items: all, branches = [] } of [
    ...doc.subcomponents,
    ...(doc.build ? [doc.build] : []),
  ]) {
    // From the last to the first, so that what comes after a branch or is in it was looked at before.
    for (const branch of branches.toReversed()) {
      const had = [
        ...all.filter(({ when }) => when === branch),
        ...branches.filter(({ within }) => within === branch),
      ];
      const isLast = branches.every((one) => gone.has(one) || !one.before.includes(branch));
      const lost = [...had, ...branches.filter(({ before }) => before.includes(branch))];
      if (isLast && lost.some((one) => gone.has(one)) && had.every((one) => gone.has(one)))
        gone.add(branch);
    }
  }
  const spans = [...gone].map(({ span }) => span);
  return deleteBuildItems(
    source,
    spans.filter(({ start, end }) => !spans.some((of) => of.start < start && of.end >= end)),
  );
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
  /** When true, bind a short `imports:` alias for the library path instead of quoting the full path inline. */
  isLibraryPath?: boolean;
  /** Optional initial options text, e.g. `{ at: [0, 0, 0] }`. */
  optionsText?: string;
  /** The subcomponent that it goes in, if not the `build:`. */
  into?: SubcomponentNode;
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
 * - Reuses or creates an `imports:` alias when inserting a library schematic.
 * - Automatically converts a single unnamed `slice:` schematic into a named `slice` + `build:`.
 */
export function addInsertToDocument(
  source: string,
  doc: DocumentNode,
  req: AddInsertRequest,
): string {
  let out = source;
  let targetRef = `"${req.target}"`;

  // 1. Ensure `imports:` alias for library paths
  if (req.isLibraryPath) {
    const existing = doc.imports.find((u) => u.path === req.target);
    if (existing) {
      targetRef = existing.alias;
    } else {
      const usedAliases = new Set([
        ...doc.imports.map((u) => u.alias),
        ...doc.params.map((p) => p.name),
        ...doc.derived.map((d) => d.name),
      ]);
      const alias = suggestAlias(req.target, usedAliases);
      targetRef = alias;

      if (doc.imports.length > 0) {
        const lastImport = doc.imports[doc.imports.length - 1];
        const insertAt = lineEndAt(out, lastImport.span.end);
        const nl = insertAt === out.length && !out.endsWith("\n") ? "\n" : "";
        out = splice(out, insertAt, insertAt, `${nl}  ${alias} = "${req.target}"\n`);
      } else {
        // Insert a new `imports:` block right after the header (before params, derived, legend, slices, shapes, subcomponents, or build).
        const sectionAnchors: Array<{ start: number; header?: string }> = [];
        if (doc.params[0])
          sectionAnchors.push({ start: doc.params[0].span.start, header: "params:" });
        if (doc.derived[0]) {
          sectionAnchors.push({ start: doc.derived[0].span.start, header: "derived:" });
        }
        if (doc.legend[0])
          sectionAnchors.push({ start: doc.legend[0].span.start, header: "legend:" });
        if (doc.slices[0]) sectionAnchors.push({ start: doc.slices[0].span.start });
        if (doc.shapes[0]) sectionAnchors.push({ start: doc.shapes[0].span.start });
        if (doc.subcomponents[0]) sectionAnchors.push({ start: doc.subcomponents[0].span.start });
        if (doc.build) sectionAnchors.push({ start: doc.build.span.start });
        sectionAnchors.sort((a, b) => a.start - b.start);
        const firstAnchor = sectionAnchors[0];
        if (firstAnchor !== undefined) {
          let pos = lineStartAt(out, firstAnchor.start);
          if (firstAnchor.header) {
            const hdr = out.lastIndexOf(firstAnchor.header, pos);
            if (hdr !== -1) pos = lineStartAt(out, hdr);
          }
          out = splice(out, pos, pos, `imports:\n  ${alias} = "${req.target}"\n\n`);
        } else {
          const sep =
            out.trim().length === 0
              ? ""
              : out.endsWith("\n\n")
                ? ""
                : out.endsWith("\n")
                  ? "\n"
                  : "\n\n";
          out = out + `${sep}imports:\n  ${alias} = "${req.target}"\n`;
        }
      }
    }
  }

  // 2. Append to what it goes in (note: if we spliced `imports:` earlier, that has moved down).
  const line = `insert ${targetRef}${req.optionsText ? " " + req.optionsText : ""}`;
  return addLines(out, doc, req.into, [line], out.length - source.length);
}

/**
 * Puts lines in as a new item, at the end of a subcomponent or else of the `build:`, which is made if there is none.
 * `delta` is how much longer the text above them became since it was parsed.
 */
export function addLines(
  source: string,
  doc: DocumentNode,
  into: SubcomponentNode | undefined,
  lines: string[],
  delta = 0,
): string {
  const out = source;
  const written = (indent: string) => lines.map((line) => `${indent}${line}\n`).join("");
  const around = into ?? doc.build;
  if (around) {
    // After an `if` that comes last, and not in it.
    const last = [
      ...around.items.filter(({ when }) => !when),
      ...(around.branches ?? []).filter(({ within }) => !within),
    ].reduce<{ span: Span } | undefined>(
      (a, b) => (a && a.span.start > b.span.start ? a : b),
      undefined,
    );
    const start = last && last.span.start + delta;
    const indent = start === undefined ? "  " : out.slice(lineStartAt(out, start), start);
    const end = lineEndAt(out, (last ?? around).span.end + delta);
    const prefix = end === out.length && !out.endsWith("\n") ? "\n" : "";
    return splice(out, end, end, prefix + written(indent.trim() ? "  " : indent));
  }

  // Place a new `build:` before `notes:` if notes exist, otherwise at EOF.
  const buildBlock = `build:\n${written("  ")}`;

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

function readLiteralVec3Node(node: ExprNode): [number, number, number] | null {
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

function readLiteralVec3(bag: OptionsBagNode | undefined): [number, number, number] | null {
  const node = bag?.entries.find((e) => e.key === "at")?.value;
  return node ? readLiteralVec3Node(node) : [0, 0, 0];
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
    ...doc.shapes.flatMap((s) => s.name ?? []),
  ]);
  const clean = base.trim() || "group";
  if (!used.has(clean)) return clean;
  for (let i = 1; ; i++) {
    const candidate = `${clean}-${i}`;
    if (!used.has(candidate)) return candidate;
  }
}

/** Every block and where it is in `at:` coordinates, for telling whether an edit changed a build. */
function blocksOf(scene: ComposedScene): string {
  return scene.cells
    .map(({ pos, cell }) => {
      const at = pos.map((v, i) => v + scene.origin[i]);
      return JSON.stringify([
        at,
        cell.id,
        cell.dir,
        cell.setting,
        cell.rawProps,
        cell.cart,
        cell.frame,
        cell.mob,
        cell.locked,
      ]);
    })
    .sort()
    .join("\n");
}

/**
 * Extracts selected `build:` items into a new `subcomponent "<name>":` above `build:`, with
 * their `at:` relative to the group's corner, and replaces them with a single
 * `insert "<name>"`. Throws, with a message for the user, if the build would not stay the same.
 */
export function groupBuildItemsIntoSubcomponent(
  source: string,
  doc: DocumentNode,
  indices: number[],
  requestedName?: string,
  composeOptions: ComposeOptions = {},
): { text: string; groupIndex: number; groupName: string } | null {
  const build = doc.build;
  if (!build || indices.length < 2) return null;
  const sorted = [...new Set(indices)]
    .filter((i) => i >= 0 && i < build.items.length)
    .sort((a, b) => a - b);
  if (sorted.length < 2) return null;
  if (build.options?.entries.some((e) => e.key === "stack")) {
    throw new Error("Items in a stacked build can't be grouped: their order sets their position.");
  }

  const { when } = build.items[sorted[0]];
  if (sorted.some((i) => build.items[i].when !== when)) {
    throw new Error("Items that are not in the same branch of an if can't be grouped.");
  }

  const groupName = suggestSubcomponentName(doc, requestedName || "group");
  const before = composeDocument(doc, composeOptions);
  const placed = sorted.map((i) => before.instances[i]).filter((inst) => inst.copyCount > 0);
  if (placed.length === 0) throw new Error("None of the selected items places any blocks.");
  // The corner of what is really there, which repeats can put below every `at:`.
  const origin = [0, 1, 2].map(
    (axis) => Math.min(...placed.map((inst) => inst.bounds.min[axis])) + before.origin[axis],
  );

  const subLines = sorted.map((idx) => {
    const item = build.items[idx];
    const lineStart = lineStartAt(source, item.span.start);
    let text = source.slice(lineStart, lineEndAt(source, item.span.end));

    const entry = (key: string) => item.options?.entries.find((e) => e.key === key);
    const key = entry("at") || !entry("offset") ? "at" : "offset";
    const node = entry(key)?.value;
    const position = node ? readLiteralVec3Node(node) : [0, 0, 0];
    if (!position) throw new Error("Items with a formula for a position can't be grouped.");

    if (origin.some((v) => v !== 0)) {
      if (item.kind !== "insert") {
        throw new Error("Inline slices and shapes can't be grouped. Give it a name and insert it.");
      }
      const rel = position.map((v, i) => v - origin[i]);
      // Edit the item's own lines, so move its offsets to the start of that text.
      const local = parseDocument(`build:\n${text}`).build!.items[0] as InsertNode;
      text = setInsertOption(`build:\n${text}`, local, key, `[${rel.join(", ")}]`).slice(7);
    }
    // In a branch it was further to the right.
    const extra = item.span.start - lineStart - 2;
    if (extra > 0) text = text.replaceAll(new RegExp(`^ {${extra}}`, "gm"), "");
    return text.endsWith("\n") ? text : text + "\n";
  });

  const firstIdx = sorted[0];
  const firstItem = build.items[firstIdx];
  const firstIndentLen = firstItem.span.start - lineStartAt(source, firstItem.span.start);
  const indent = " ".repeat(Math.max(2, firstIndentLen));
  const replacementLine = `${indent}insert "${groupName}" { at: [${origin.join(", ")}] }\n`;

  let out = source;
  for (let i = sorted.length - 1; i >= 0; i--) {
    const item = build.items[sorted[i]];
    const start = lineStartAt(out, item.span.start);
    const end = lineEndAt(out, item.span.end);
    out = splice(out, start, end, i === 0 ? replacementLine : "");
  }

  // The group resolves overlaps the way the build it came from did.
  const inherited = (build.options?.entries ?? [])
    .filter((e) => e.key === "overlap" || e.key === "overlap-mode")
    .map((e) => ({ key: e.key, valueText: source.slice(e.value.span.start, e.value.span.end) }));
  const header = [`subcomponent "${groupName}"`, rebuildOptionsBag(inherited)]
    .filter(Boolean)
    .join(" ");
  const buildHeaderStart = lineStartAt(out, build.span.start);
  out = splice(out, buildHeaderStart, buildHeaderStart, `${header}:\n${subLines.join("")}\n`);

  const after = composeDocument(parseDocument(out, composeOptions), composeOptions);
  if (after.errors.length > before.errors.length || blocksOf(after) !== blocksOf(before)) {
    throw new Error("Grouping these would change the build, because their order matters here.");
  }

  return { text: out, groupIndex: firstIdx, groupName };
}
