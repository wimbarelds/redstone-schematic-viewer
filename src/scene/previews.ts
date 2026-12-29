// Pictures of schematics, and what can be told from their blocks.
import { resolveBlocks, type PlacedBlock, type Vec } from "../minecraft/blocks";
import type { Facts } from "../browse/browse-filter";
import { documentOf, resolveLibraryDocument, type Entry } from "../library/catalog";
import { frameOf } from "../minecraft/models/frames";
import { isItem } from "../minecraft/items";
import { listMaterials } from "../minecraft/materials";
import type { View } from "../language/cell";
import { blockstateProperties, isBlock } from "../minecraft/resources";
import type { DocumentNode } from "../language/ast";
import { composeDocument, type ComposedScene } from "../language/compose";

export interface PreviewScene {
  size: Vec;
  view: View;
  blocks: PlacedBlock[];
}

/** The address of a picture, made in steps so that the page can respond in between, or null if there is none. */
export type Drawing<T = string | null> = Generator<void, T>;

export interface PreviewCallbacks {
  render: (scene: PreviewScene, width: number, height: number) => Drawing<string>;
  ensureFrame: (id: string, item: string) => void;
}

export type Previews = ReturnType<typeof createPreviews>;

function viewOf(doc: DocumentNode, size: Vec): View {
  const planes: string[] = [];
  for (const s of [...doc.slices, ...doc.shapes]) {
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
    statesOf: blockstateProperties,
  });

export function createPreviews(cb: PreviewCallbacks) {
  // The catalog makes new entries whenever the library changes, so these cannot go stale.
  const facts = new WeakMap<Entry, Facts>();
  let thumbnails = new WeakMap<Entry, string>();
  /** What the facts were read from, kept for the picture that mostly follows. */
  const scenes = new WeakMap<Entry, ComposedScene>();

  function sceneFor(
    doc: DocumentNode,
    composed = compose(doc),
  ): (PreviewScene & { paramNames: string[] }) | null {
    if (composed.cells.length === 0) return null;
    for (const placed of composed.cells) {
      const frame = frameOf(placed.cell);
      if (frame) cb.ensureFrame(frame.id, frame.item);
    }
    const view = viewOf(doc, composed.size);
    const { size, blocks } = resolveBlocks(composed.cells, composed.size);
    return { size, view, blocks, paramNames: composed.params.map((p) => p.name) };
  }

  return {
    sceneFor,
    render: cb.render,

    factsOf(entry: Entry): Facts {
      let known = facts.get(entry);
      if (!known) {
        const doc = documentOf(entry, isBlock);
        const composed = compose(doc);
        const { size, cells } = composed;
        scenes.set(entry, composed);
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

    *thumbnail(entry: Entry): Drawing {
      const known = thumbnails.get(entry);
      if (known) return known;
      const scene = sceneFor(documentOf(entry, isBlock), scenes.get(entry));
      scenes.delete(entry);
      if (!scene) return null;
      yield;
      // After a change of textures in the meantime, this picture is of no use for later.
      const pictures = thumbnails;
      const url = yield* cb.render(scene, 320, 240);
      pictures.set(entry, url);
      return url;
    },

    /** Forgets the pictures, after a change of textures. */
    clear() {
      thumbnails = new WeakMap();
    },
  };
}

/** How long pictures may be drawn in one frame, in milliseconds. */
const DRAW_TIME = 8;

/** Draws the pictures in a scrolling list as they come into view, as far in each frame as there is time for. */
export function createLazyPictures(root: HTMLElement) {
  const waiting = new Map<Element, () => Drawing>();
  let queue: HTMLElement[] = [];
  let current: { box: HTMLElement; drawing: Drawing } | undefined;
  let frame = 0;

  const flush = () => {
    frame = 0;
    const start = performance.now();
    while ((current || queue.length) && performance.now() - start < DRAW_TIME) {
      if (!current) {
        const box = queue.shift()!;
        const draw = waiting.get(box);
        waiting.delete(box);
        if (!draw || !box.isConnected) continue;
        current = { box, drawing: draw() };
      }
      const { box, drawing } = current;
      const { done, value } = drawing.next();
      if (!done) continue;
      current = undefined;
      if (value) box.replaceChildren(picture(value));
      else box.textContent = "No preview";
    }
    if (current || queue.length) frame = requestAnimationFrame(flush);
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
    add(box: HTMLElement, draw: () => Drawing) {
      box.textContent = "…";
      // Its name is next to it.
      box.ariaHidden = "true";
      waiting.set(box, draw);
      observer.observe(box);
    },
    /** Drops everything that has not been drawn yet. */
    stop() {
      cancelAnimationFrame(frame);
      frame = 0;
      queue = [];
      // So that it can clean up.
      current?.drawing.return(null);
      current = undefined;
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
