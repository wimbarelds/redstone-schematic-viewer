// Maps an editor caret offset to the deepest enclosing v2 AST node and the 3D blocks it represents.
import type { PlacedBlock } from "../minecraft/blocks";
import type { ComposeBody, DocumentNode, ShapeNode, SliceNode, Span } from "./ast";
import type { PlacedInstance } from "./compose";

export interface CaretHighlightTarget {
  /** Stable cache key for WebGL silhouette batching. */
  key: string;
  /** Human-readable description of what the caret is on. */
  label: string;
  /** Source span to tint subtly inside the editor canvas. */
  span: Span;
  /** 3D blocks in the composed scene represented by this AST node. */
  blocks: PlacedBlock[];
}

function contains(span: Span, offset: number): boolean {
  return offset >= span.start && offset <= span.end;
}

function sameSpan(a: Span | undefined, b: Span): boolean {
  return Boolean(a && a.start === b.start && a.end === b.end);
}

function matchSlice(
  slice: SliceNode,
  offset: number,
  blocks: PlacedBlock[],
): CaretHighlightTarget | null {
  if (!contains(slice.span, offset)) return null;

  // Check individual pipe cells first (most specific)
  for (const layer of slice.layers) {
    for (const row of layer) {
      if (!contains(row.span, offset)) continue;
      for (const tok of row.cells) {
        if (contains(tok.span, offset)) {
          const matched = blocks.filter((b) => sameSpan(b.provenance?.cellSpan, tok.span));
          if (matched.length > 0) {
            return {
              key: `caret:cell:${tok.span.start}:${tok.span.end}:${matched.length}`,
              label: `cell ${tok.raw}`,
              span: tok.span,
              blocks: matched,
            };
          }
          return null;
        }
      }
      // On row delimiters/whitespace -> highlight whole row
      const rowMatched = blocks.filter((b) => sameSpan(b.provenance?.rowSpan, row.span));
      if (rowMatched.length > 0) {
        return {
          key: `caret:row:${row.span.start}:${row.span.end}:${rowMatched.length}`,
          label: `slice row (line ${row.line})`,
          span: row.span,
          blocks: rowMatched,
        };
      }
      return null;
    }
  }

  // On the label of layers -> highlight all layers that have it
  const label = slice.layerLabels?.find(({ span }) => contains(span, offset));
  if (label) {
    const rows = new Set(
      slice.layers.flatMap((layer, k) =>
        slice.layerLabels?.findLast(({ from }) => from <= k)?.text === label.text
          ? layer.map(({ span }) => span.start)
          : [],
      ),
    );
    const matched = blocks.filter(({ provenance }) => rows.has(provenance?.rowSpan?.start ?? -1));
    if (matched.length > 0) {
      return {
        key: `caret:layers:${label.span.start}:${label.span.end}:${matched.length}`,
        label: label.text,
        span: label.span,
        blocks: matched,
      };
    }
  }

  // On slice header/options -> highlight entire slice
  const sliceMatched = blocks.filter((b) => sameSpan(b.provenance?.sliceSpan, slice.span));
  if (sliceMatched.length > 0) {
    return {
      key: `caret:slice:${slice.span.start}:${slice.span.end}:${sliceMatched.length}`,
      label: slice.name ? `slice "${slice.name}"` : (slice.label?.text ?? "slice"),
      span: slice.span,
      blocks: sliceMatched,
    };
  }
  return null;
}

function matchShape(
  shape: ShapeNode,
  offset: number,
  blocks: PlacedBlock[],
): CaretHighlightTarget | null {
  if (!contains(shape.span, offset)) return null;
  const step = shape.steps.find(({ span }) => contains(span, offset));
  const drawn =
    step && blocks.filter(({ provenance }) => sameSpan(provenance?.cellSpan, step.span));
  if (step && drawn?.length) {
    return {
      key: `caret:step:${step.span.start}:${step.span.end}:${drawn.length}`,
      label: step.kind,
      span: step.span,
      blocks: drawn,
    };
  }
  // What places nothing by itself, such as a hole, shows the shape that it is part of.
  const all = blocks.filter(({ provenance }) => sameSpan(provenance?.sliceSpan, shape.span));
  if (all.length === 0) return null;
  return {
    key: `caret:shape:${shape.span.start}:${shape.span.end}:${all.length}`,
    label: shape.name ? `shape "${shape.name}"` : (shape.label?.text ?? "shape"),
    span: step?.span ?? shape.nameSpan ?? shape.span,
    blocks: all,
  };
}

function matchComposeItems(
  { items, branches = [] }: ComposeBody,
  offset: number,
  blocks: PlacedBlock[],
  instances: PlacedInstance[],
): CaretHighlightTarget | null {
  for (const item of items) {
    if (!contains(item.span, offset)) continue;
    if (item.kind === "slice") {
      return matchSlice(item, offset, blocks);
    }
    if (item.kind === "shape") return matchShape(item, offset, blocks);
    // `insert` node: match via top-level PlacedInstance or provenance.insertSpans
    const inst = instances.find((i) => sameSpan(i.astNode.span, item.span));
    const matched = inst
      ? blocks.filter((b) => b.instanceId === inst.id)
      : blocks.filter((b) => b.provenance?.insertSpans?.some((s) => sameSpan(s, item.span)));
    if (matched.length > 0) {
      return {
        key: `caret:ins:${item.span.start}:${item.span.end}:${matched.length}`,
        label: item.label?.text ?? (inst ? `insert ${inst.target}` : "insert"),
        span: item.span,
        blocks: matched,
      };
    }
    return null;
  }
  // On an `if` it is all that is in that branch.
  const branch = branches.find(({ headerSpan }) => contains(headerSpan, offset));
  if (!branch) return null;
  const { start, end } = branch.span;
  const isInBranch = (span?: Span) => span !== undefined && span.start >= start && span.end <= end;
  const placed = new Set(instances.flatMap((i) => (isInBranch(i.astNode.span) ? i.id : [])));
  const matched = blocks.filter(
    ({ instanceId, provenance: from }) =>
      (instanceId !== undefined && placed.has(instanceId)) ||
      isInBranch(from?.sliceSpan) ||
      from?.insertSpans?.some(isInBranch),
  );
  if (!matched.length) return null;
  return {
    key: `caret:branch:${start}:${end}:${matched.length}`,
    label: branch.kind,
    span: branch.headerSpan,
    blocks: matched,
  };
}

/**
 * Finds the most specific AST node under `offset` that maps to rendered 3D blocks.
 * Returns `null` when the caret is on comments, blank lines, headers, or unplaced definitions.
 */
export function findCaretTarget(
  doc: DocumentNode,
  offset: number,
  blocks: PlacedBlock[],
  instances: PlacedInstance[],
): CaretHighlightTarget | null {
  if (blocks.length === 0) return null;

  // 1. Top-level slices (cell -> row -> whole slice)
  for (const slice of doc.slices) {
    const hit = matchSlice(slice, offset, blocks);
    if (hit) return hit;
  }

  for (const shape of doc.shapes) {
    const hit = matchShape(shape, offset, blocks);
    if (hit) return hit;
  }

  // 2. `build:` items (inline slice cell/row/slice, or `insert`)
  if (doc.build && contains(doc.build.span, offset)) {
    const hit = matchComposeItems(doc.build, offset, blocks, instances);
    if (hit) return hit;
  }

  // 3. `subcomponent` local slices, legend entries, items, or header
  for (const sub of doc.subcomponents) {
    if (!contains(sub.span, offset)) continue;
    for (const localSlice of sub.slices ?? []) {
      const sliceHit = matchSlice(localSlice, offset, blocks);
      if (sliceHit) return sliceHit;
    }
    for (const entry of sub.legend ?? []) {
      if (!contains(entry.span, offset)) continue;
      const matched = blocks.filter((b) => b.provenance?.legendStart === entry.span.start);
      if (matched.length > 0) {
        return {
          key: `caret:sublegend:${sub.name}:${entry.symbol}:${matched.length}`,
          label: `${entry.symbol} = ${entry.blockId}`,
          span: entry.span,
          blocks: matched,
        };
      }
      return null;
    }
    const itemHit = matchComposeItems(sub, offset, blocks, instances);
    if (itemHit) return itemHit;
    const subMatched = blocks.filter((b) => b.provenance?.subcomponentNames?.includes(sub.name));
    if (subMatched.length > 0) {
      return {
        key: `caret:sub:${sub.span.start}:${sub.span.end}:${subMatched.length}`,
        label: `subcomponent "${sub.name}"`,
        span: sub.nameSpan,
        blocks: subMatched,
      };
    }
    return null;
  }

  // 4. `legend:` entries -> highlight all blocks using that legend symbol (or block ID fallback)
  for (const entry of doc.legend) {
    if (!contains(entry.span, offset)) continue;
    let matched = blocks.filter((b) => b.provenance?.legendStart === entry.span.start);
    if (matched.length === 0) {
      matched = blocks.filter((b) => b.id === entry.blockId);
    }
    if (matched.length > 0) {
      return {
        key: `caret:legend:${entry.symbol}:${matched.length}`,
        label: `${entry.symbol} = ${entry.blockId}`,
        span: entry.span,
        blocks: matched,
      };
    }
    return null;
  }

  // 5. `imports:` declarations -> highlight all blocks imported via that alias
  for (const imp of doc.imports) {
    if (!contains(imp.span, offset)) continue;
    const matched = blocks.filter((b) => b.provenance?.importAlias === imp.alias);
    if (matched.length > 0) {
      return {
        key: `caret:import:${imp.alias}:${matched.length}`,
        label: `import ${imp.alias}`,
        span: imp.span,
        blocks: matched,
      };
    }
    return null;
  }

  // 6. `notes:` entries -> highlight all blocks tagged with that note number
  for (const note of doc.notes) {
    if (!contains(note.span, offset)) continue;
    const matched = blocks.filter((b) => b.cell.notes.includes(note.number));
    if (matched.length > 0) {
      return {
        key: `caret:note:${note.number}:${matched.length}`,
        label: `note ${note.number}`,
        span: note.span,
        blocks: matched,
      };
    }
    return null;
  }

  return null;
}

/**
 * Finds the best root-document source span for a block clicked in the 3D viewport.
 * In Viewer mode (`preferInstance = false`), prefers the exact pipe cell token before falling back
 * to its placing `insert` statement. In Composer mode (`preferInstance = true`), prefers the
 * top-level `build:` instance statement.
 */
export function findSpanForBlock(
  block: PlacedBlock,
  instances: PlacedInstance[],
  preferInstance = false,
): Span | null {
  const instSpan = block.instanceId
    ? instances.find((i) => i.id === block.instanceId)?.astNode.span
    : undefined;
  const prov = block.provenance;
  const insertSpan = prov?.insertSpans?.[prov.insertSpans.length - 1];

  if (preferInstance) {
    return instSpan ?? insertSpan ?? prov?.cellSpan ?? prov?.sliceSpan ?? null;
  }
  return prov?.cellSpan ?? instSpan ?? insertSpan ?? prov?.sliceSpan ?? null;
}
