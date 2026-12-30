// The dialog to add a part: a component of the library, something that is in the schematic already, or a block.
import { createTabs } from "../ui/tabs";
import type { Vec } from "../minecraft/blocks";
import { entries, onCatalogChange, resolveLibraryDocument } from "../library/catalog";
import {
  createLazyPictures,
  picture,
  type Drawing,
  type Previews,
  type PreviewScene,
} from "../scene/previews";
import { isBlock } from "../minecraft/resources";
import { hasBlocks, type DocumentNode } from "../language/ast";
import { parseDocument } from "../language/parser";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const COMMON_BLOCKS = [
  "smooth_stone",
  "white_stained_glass",
  "glass",
  "redstone_wire",
  "repeater:e1",
  "comparator:e",
  "redstone_torch:u",
  "redstone_lamp",
  "waxed_copper_bulb",
  "hopper:d",
  "observer:e",
  "piston:e",
  "sticky_piston:e",
  "slime_block",
  "obsidian",
  "quartz_block",
  "note_block",
  "oak_trapdoor:e",
];

type AddTab = "component" | "local" | "block";

interface Options {
  getSource: () => string;
  getDocument: () => DocumentNode;
  onAdd: (target: string, isLibraryPath: boolean) => void;
  previews: Previews;
  setPreviewScene: (scene: PreviewScene | null) => void;
  resetPreviewCamera: () => void;
}

export function createAddDialog(cb: Options) {
  const addDialog = $<HTMLDialogElement>("add-dialog");
  const addSearchEl = $<HTMLInputElement>("add-search");
  const addGridEl = $("add-grid");
  const addPreviewEl = $("add-preview");
  const addPreviewStageEl = $("add-preview-stage");
  const addPreviewCanvasEl = $<HTMLCanvasElement>("add-preview-canvas");
  const addPreviewResetBtn = $<HTMLButtonElement>("add-preview-reset");
  const addPreviewInfoEl = $("add-preview-info");
  const addCountEl = $("add-count");
  const addCloseBtn = $<HTMLButtonElement>("add-close");
  const addCancelBtn = $<HTMLButtonElement>("add-cancel");
  const addConfirmBtn = $<HTMLButtonElement>("add-confirm");

  interface AddCandidate {
    cacheKey: string;
    title: string;
    subtitle: string;
    target: string;
    isLibraryPath: boolean;
    tags?: string[];
    variant?: string;
    params?: string[];
    buildPreviewScene: () => PreviewScene | null;
  }

  let activeTab: AddTab = "component";
  let pickedCandidate: AddCandidate | null = null;

  const thumbCache = new Map<string, string>();
  const sceneCache = new Map<string, PreviewScene | null>();
  const metaCache = new Map<string, { size: Vec; blockCount: number; params: string[] }>();

  const pictures = createLazyPictures(addGridEl);
  const buildSceneForDoc = cb.previews.sceneFor;

  const getPreviewScene = (cand: AddCandidate): PreviewScene | null => {
    if (sceneCache.has(cand.cacheKey)) return sceneCache.get(cand.cacheKey) ?? null;
    const preview = cand.buildPreviewScene();
    sceneCache.set(cand.cacheKey, preview);
    if (preview && !metaCache.has(cand.cacheKey)) {
      metaCache.set(cand.cacheKey, {
        size: preview.size,
        blockCount: preview.blocks.length,
        params: cand.params ?? [],
      });
    }
    return preview;
  };

  function* getThumbnail(cand: AddCandidate): Drawing {
    const hit = thumbCache.get(cand.cacheKey);
    if (hit) return hit;
    const preview = getPreviewScene(cand);
    if (!preview) return null;
    const url = yield* cb.previews.render(preview, 160, 120);
    thumbCache.set(cand.cacheKey, url);
    return url;
  }

  createTabs<AddTab>($("add-tabs"), $("add-panel"), (tab) => {
    activeTab = tab;
    renderAddGrid();
  });

  const addBodyEl = addGridEl.parentElement!;

  function renderPreviewPane() {
    const hasSelection = Boolean(pickedCandidate);
    addConfirmBtn.disabled = !hasSelection;
    addPreviewEl.hidden = !hasSelection;
    addBodyEl.classList.toggle("has-preview", hasSelection);
    if (!pickedCandidate) {
      cb.setPreviewScene(null);
      addPreviewInfoEl.replaceChildren();
      return;
    }

    const cand = pickedCandidate;
    const preview = getPreviewScene(cand);
    addPreviewStageEl.hidden = !preview;
    cb.setPreviewScene(preview);

    const title = document.createElement("div");
    title.className = "add-preview-title";
    title.textContent = cand.title;

    const pathEl = document.createElement("div");
    pathEl.className = "add-preview-path";
    pathEl.textContent = cand.subtitle;

    const meta = metaCache.get(cand.cacheKey);
    const dl = document.createElement("dl");
    dl.className = "add-preview-meta";
    const addRow = (k: string, v: string) => {
      const dt = document.createElement("dt");
      dt.textContent = k;
      const dd = document.createElement("dd");
      dd.textContent = v;
      dl.append(dt, dd);
    };
    if (meta) {
      addRow("Size", `${meta.size[0]}×${meta.size[1]}×${meta.size[2]}`);
      addRow("Blocks", String(meta.blockCount));
    }
    if (cand.variant) addRow("Variant", cand.variant);
    if (cand.tags?.length) addRow("Tags", cand.tags.join(", "));
    const paramNames = cand.params?.length ? cand.params : (meta?.params ?? []);
    if (paramNames.length) addRow("Params", paramNames.join(", "));

    addPreviewInfoEl.replaceChildren(title, pathEl, dl);
  }

  function collectCandidates(): AddCandidate[] {
    const query = addSearchEl.value.trim().toLowerCase();
    const list: AddCandidate[] = [];

    if (activeTab === "component") {
      const filtered = entries.filter((e) => {
        if (e.tier !== activeTab) return false;
        if (!query) return true;
        return `${e.name} ${e.variant ?? ""} ${e.path} ${[...e.tags, ...Object.values(e.attributes).flat()].join(" ")}`
          .toLowerCase()
          .includes(query);
      });
      for (const entry of filtered) {
        const title = entry.variant ? `${entry.name} (${entry.variant})` : entry.name;
        const libDoc = resolveLibraryDocument(entry.path, isBlock);
        // A collection of parts can only be used by those parts.
        if (libDoc && !libDoc.build) continue;
        list.push({
          cacheKey: `lib:${entry.path}:${entry.text.length}`,
          title,
          subtitle: entry.path,
          target: entry.path,
          isLibraryPath: true,
          tags: entry.tags,
          variant: entry.variant,
          params: libDoc?.params.map((p) => p.name) ?? [],
          buildPreviewScene: () => {
            const doc = resolveLibraryDocument(entry.path, isBlock);
            return doc ? buildSceneForDoc(doc) : null;
          },
        });
      }
    } else if (activeTab === "local") {
      const srcLen = cb.getSource().length;
      const currentDoc = cb.getDocument();
      const slices = currentDoc.slices.filter((s) => s.name);
      const subs = currentDoc.subcomponents;
      const shapes = currentDoc.shapes.filter((s) => s.name && hasBlocks(s, currentDoc.shapes));
      const makeLocalPreview = (name: string) => () => {
        // At the end, as everything it can name comes before it.
        const span = { start: srcLen, end: srcLen, line: 1, col: 1 };
        const synthetic: DocumentNode = {
          ...currentDoc,
          build: {
            kind: "build",
            items: [
              {
                kind: "insert",
                target: { kind: "string", value: name, span },
                span,
              },
            ],
            span,
          },
        };
        return buildSceneForDoc(synthetic);
      };
      for (const s of slices) {
        if (query && !s.name!.toLowerCase().includes(query)) continue;
        list.push({
          cacheKey: `local-slice:${s.name}:${srcLen}`,
          title: s.name!,
          subtitle: "local slice",
          target: s.name!,
          isLibraryPath: false,
          buildPreviewScene: makeLocalPreview(s.name!),
        });
      }
      for (const { name } of shapes) {
        if (query && !name!.toLowerCase().includes(query)) continue;
        list.push({
          cacheKey: `local-shape:${name}:${srcLen}`,
          title: name!,
          subtitle: "shape",
          target: name!,
          isLibraryPath: false,
          buildPreviewScene: makeLocalPreview(name!),
        });
      }
      for (const sub of subs) {
        if (query && !sub.name.toLowerCase().includes(query)) continue;
        list.push({
          cacheKey: `local-sub:${sub.name}:${srcLen}`,
          title: sub.name,
          subtitle: "subcomponent",
          target: sub.name,
          isLibraryPath: false,
          buildPreviewScene: makeLocalPreview(sub.name),
        });
      }
    } else {
      const names: string[] = [];
      if (query) {
        const clean = query.replace(/^minecraft:/, "").split(/[:[]/)[0];
        if (isBlock(clean)) names.push(query);
      }
      for (const b of COMMON_BLOCKS) {
        if (query && !b.toLowerCase().includes(query)) continue;
        if (names.includes(b)) continue;
        names.push(b);
      }
      for (const b of names) {
        list.push({
          cacheKey: `block:${b}`,
          title: b,
          subtitle: "1×1×1 block",
          target: b,
          isLibraryPath: false,
          buildPreviewScene: () => {
            const doc = parseDocument(`build:\n  insert "${b}"`, { isBlock });
            return buildSceneForDoc(doc);
          },
        });
      }
    }
    return list;
  }

  function renderAddGrid() {
    if (!addDialog.open) return;
    pictures.stop();

    const candidates = collectCandidates();
    addCountEl.textContent = `${candidates.length} item${candidates.length === 1 ? "" : "s"}`;

    if (pickedCandidate && !candidates.some((c) => c.cacheKey === pickedCandidate!.cacheKey)) {
      pickedCandidate = null;
    }

    if (candidates.length === 0) {
      addGridEl.innerHTML = '<div class="muted empty-hint">No matching items.</div>';
      renderPreviewPane();
      return;
    }

    const tileButtons: HTMLButtonElement[] = [];
    const tiles = candidates.map((cand) => {
      const tile = document.createElement("button");
      tile.type = "button";
      tile.role = "option";
      tile.className = `tile${pickedCandidate?.cacheKey === cand.cacheKey ? " selected" : ""}`;
      tile.ariaSelected = String(pickedCandidate?.cacheKey === cand.cacheKey);
      tile.dataset.target = cand.target;

      const thumbBox = document.createElement("div");
      thumbBox.className = "tile-picture";
      const cached = thumbCache.get(cand.cacheKey);
      if (cached) thumbBox.append(picture(cached));
      else pictures.add(thumbBox, () => getThumbnail(cand));

      const nameEl = document.createElement("span");
      nameEl.className = "tile-name";
      nameEl.textContent = cand.title;

      const subEl = document.createElement("span");
      subEl.className = "tile-sub";
      subEl.textContent = cand.variant ?? cand.subtitle;

      tile.append(thumbBox, nameEl, subEl);
      tile.addEventListener("click", () => {
        pickedCandidate = pickedCandidate?.cacheKey === cand.cacheKey ? null : cand;
        for (const t of tileButtons) {
          const on = Boolean(pickedCandidate) && t === tile;
          t.classList.toggle("selected", on);
          t.ariaSelected = String(on);
        }
        renderPreviewPane();
      });
      tile.addEventListener("dblclick", () => {
        pickedCandidate = cand;
        confirmAdd();
      });
      tileButtons.push(tile);
      return tile;
    });

    addGridEl.replaceChildren(...tiles);
    renderPreviewPane();
  }

  function closeAddDialog() {
    pictures.stop();
    addDialog.close();
  }

  function confirmAdd() {
    if (!pickedCandidate) return;
    const { target, isLibraryPath } = pickedCandidate;
    closeAddDialog();
    cb.onAdd(target, isLibraryPath);
  }

  addCloseBtn.addEventListener("click", closeAddDialog);
  addCancelBtn.addEventListener("click", closeAddDialog);
  addConfirmBtn.addEventListener("click", confirmAdd);
  addPreviewResetBtn.addEventListener("click", () => cb.resetPreviewCamera());
  addPreviewCanvasEl.addEventListener("dblclick", () => cb.resetPreviewCamera());
  let addBackdropDown = false;
  addDialog.addEventListener("pointerdown", (event) => {
    addBackdropDown = event.target === addDialog;
  });
  addDialog.addEventListener("click", (event) => {
    if (addBackdropDown && event.target === addDialog) closeAddDialog();
    addBackdropDown = false;
  });
  addDialog.addEventListener("cancel", () => pictures.stop());

  addSearchEl.addEventListener("input", renderAddGrid);
  function clearPreviewCache() {
    thumbCache.clear();
    sceneCache.clear();
    metaCache.clear();
    if (addDialog.open) renderAddGrid();
  }
  onCatalogChange(clearPreviewCache);

  return {
    show() {
      pickedCandidate = null;
      addSearchEl.value = "";
      addDialog.showModal();
      renderAddGrid();
      addSearchEl.focus();
    },
    clearPreviewCache,
  };
}
