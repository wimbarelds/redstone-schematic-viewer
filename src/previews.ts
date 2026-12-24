// Pictures of schematics, and what can be told from their blocks.
import { resolveBlocks, type PlacedBlock, type Vec } from "./blocks";
import type { Facts } from "./browse-filter";
import { resolveLibraryDocument, type Entry } from "./catalog";
import { frameOf } from "./frames";
import { isItem } from "./items";
import { listMaterials } from "./materials";
import type { View } from "./parser";
import { isBlock } from "./resources";
import type { DocumentNode } from "./v2/ast";
import { composeDocument } from "./v2/compose";

export interface PreviewScene {
  size: Vec;
  view: View;
  blocks: PlacedBlock[];
}

export interface PreviewCallbacks {
  render: (scene: PreviewScene, width: number, height: number) => string;
  ensureFrame: (id: string, item: string) => void;
}

export type Previews = ReturnType<typeof createPreviews>;

function viewOf(doc: DocumentNode, size: Vec): View {
  const planes: string[] = [];
  for (const s of doc.slices) {
    const p = s.options?.entries.find((e) => e.key === "plane")?.value;
    if (p?.kind === "ident") planes.push(p.name.toLowerCase());
    else if (p?.kind === "string") planes.push(p.value.toLowerCase());
  }
  return planes.length > 0 && planes.every((p) => p === "xz") && size[1] <= 3 ? "top" : "side";
}

const compose = (doc: DocumentNode) =>
  composeDocument(doc, {
    resolveSchematic: (path) => resolveLibraryDocument(path, isBlock),
    isBlock,
    isItem,
  });

export function createPreviews(cb: PreviewCallbacks) {
  // The catalog makes new entries whenever the library changes, so these cannot go stale.
  const facts = new WeakMap<Entry, Facts>();
  let thumbnails = new WeakMap<Entry, string>();

  function sceneFor(doc: DocumentNode): (PreviewScene & { paramNames: string[] }) | null {
    const composed = compose(doc);
    if (composed.cells.length === 0) return null;
    for (const placed of composed.cells) {
      const frame = frameOf(placed.cell);
      if (frame) cb.ensureFrame(frame.id, frame.item);
    }
    const view = viewOf(doc, composed.size);
    const { size, blocks } = resolveBlocks(composed.cells, composed.size, view === "top");
    return { size, view, blocks, paramNames: composed.params.map((p) => p.name) };
  }

  return {
    sceneFor,
    render: cb.render,

    factsOf(entry: Entry): Facts {
      let known = facts.get(entry);
      if (!known) {
        const doc = resolveLibraryDocument(entry.path, isBlock)!;
        const { size, cells } = compose(doc);
        const materials = listMaterials(
          cells.map(({ cell }) => cell),
          new Map(),
        );
        known = {
          size,
          count: materials.reduce((sum, { count }) => sum + count, 0),
          blockIds: materials.map(({ id }) => id),
          adjustable: doc.params.length > 0,
        };
        facts.set(entry, known);
      }
      return known;
    },

    thumbnail(entry: Entry): string | null {
      const known = thumbnails.get(entry);
      if (known) return known;
      const doc = resolveLibraryDocument(entry.path, isBlock);
      const scene = doc && sceneFor(doc);
      if (!scene) return null;
      const url = cb.render(scene, 320, 240);
      thumbnails.set(entry, url);
      return url;
    },

    /** Forgets the pictures, after a change of textures. */
    clear() {
      thumbnails = new WeakMap();
    },
  };
}

/** Draws the pictures in a scrolling list as they come into view, a few in each frame. */
export function createLazyPictures(root: HTMLElement) {
  const waiting = new Map<Element, () => string | null>();
  let queue: HTMLElement[] = [];
  let frame = 0;

  const flush = () => {
    frame = 0;
    for (const box of queue.splice(0, 2)) {
      const draw = waiting.get(box);
      waiting.delete(box);
      if (!draw || !box.isConnected) continue;
      const url = draw();
      if (url) box.replaceChildren(picture(url));
      else box.innerHTML = '<span class="thumb-loading">No preview</span>';
    }
    if (queue.length) frame = requestAnimationFrame(flush);
  };
  const observer = new IntersectionObserver(
    (seen) => {
      for (const { isIntersecting, target } of seen) {
        if (!isIntersecting) continue;
        observer.unobserve(target);
        queue.push(target as HTMLElement);
      }
      if (queue.length && !frame) frame = requestAnimationFrame(flush);
    },
    { root, rootMargin: "120px" },
  );

  return {
    add(box: HTMLElement, draw: () => string | null) {
      box.innerHTML = '<span class="thumb-loading">…</span>';
      waiting.set(box, draw);
      observer.observe(box);
    },
    /** Drops everything that has not been drawn yet. */
    stop() {
      cancelAnimationFrame(frame);
      frame = 0;
      queue = [];
      waiting.clear();
      observer.disconnect();
    },
  };
}

export function picture(url: string) {
  const img = document.createElement("img");
  img.src = url;
  img.alt = "";
  return img;
}
