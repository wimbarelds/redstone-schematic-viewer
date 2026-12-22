// Visual Composer UI: Scene Outliner, Add Component preview modal, and surgical AST Inspector.
import { resolveBlocks, type PlacedBlock, type Vec } from "./blocks";
import { entries, onCatalogChange, resolveLibraryDocument } from "./catalog";
import { frameOf } from "./frames";
import { isItem } from "./items";
import type { View } from "./parser";
import { isBlock } from "./resources";
import type { DocumentNode, ExprNode, InsertNode, OptionsBagNode } from "./v2/ast";
import {
  addInsertToDocument,
  deleteBuildItem,
  deleteBuildItems,
  duplicateBuildItem,
  duplicateBuildItems,
  groupBuildItemsIntoSubcomponent,
  moveBuildItem,
  nudgeInserts,
  setInsertOption,
  setInsertParam,
  suggestSubcomponentName,
} from "./v2/ast-edit";
import { composeDocument, type ComposedScene, type PlacedInstance } from "./v2/compose";
import { evalExpr, type Value } from "./v2/expr";
import { parseDocument } from "./v2/parser";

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

type AddTab = "component" | "module" | "local" | "block";

export interface PreviewScene {
  size: Vec;
  view: View;
  blocks: PlacedBlock[];
}

export interface ComposerCallbacks {
  getSource: () => string;
  applySource: (nextSource: string, keepSelectionIndices?: number[]) => void;
  onSelectInstance: (instanceId: string | null, additive: boolean) => void;
  renderPreview: (
    size: Vec,
    view: View,
    blocks: PlacedBlock[],
    width: number,
    height: number,
  ) => string;
  setPreviewScene: (scene: PreviewScene | null) => void;
  resetPreviewCamera: () => void;
  ensureFrame: (id: string, item: string) => void;
}

export interface ComposerHandle {
  sync(doc: DocumentNode, scene: ComposedScene, selectedInstanceIds: Set<string>): void;
  clearPreviewCache(): void;
}

function getOpt(bag: OptionsBagNode | undefined, key: string): ExprNode | undefined {
  return bag?.entries.find((e) => e.key === key)?.value;
}

function readLiteralVec3(node: ExprNode | undefined): [number, number, number] | null {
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

function readRotateDeg(node: ExprNode | undefined): 0 | 90 | 180 | 270 {
  if (!node) return 0;
  if (node.kind === "angle") return node.degrees;
  if (
    node.kind === "number" &&
    (node.value === 0 || node.value === 90 || node.value === 180 || node.value === 270)
  ) {
    return node.value;
  }
  if (node.kind === "string") {
    const m = node.value.trim().match(/^(\d+)(ccw|cw)?$/i);
    if (m) {
      const deg = Number(m[1]);
      if (deg === 0 || deg === 90 || deg === 180 || deg === 270) {
        return (m[2]?.toLowerCase() === "ccw" ? (360 - deg) % 360 : deg) as 0 | 90 | 180 | 270;
      }
    }
  }
  return 0;
}

function readFlips(node: ExprNode | undefined): Set<"x" | "z"> {
  const out = new Set<"x" | "z">();
  if (!node) return out;
  const list = node.kind === "array" ? node.elements : [node];
  for (const el of list) {
    const kw = el.kind === "ident" ? el.name : el.kind === "string" ? el.value : "";
    if (kw === "x" || kw === "z") out.add(kw);
  }
  return out;
}

function readKeyword(node: ExprNode | undefined, fallback: string): string {
  if (!node) return fallback;
  if (node.kind === "ident") return node.name;
  if (node.kind === "string") return node.value;
  return fallback;
}

interface AxisRepeats {
  editable: boolean;
  x: number;
  y: number;
  z: number;
  rawSummary?: string;
}

function readAxisRepeats(node: ExprNode | undefined, source: string): AxisRepeats {
  if (!node) return { editable: true, x: 1, y: 1, z: 1 };
  if (node.kind === "object") {
    const res = { editable: true, x: 1, y: 1, z: 1 };
    for (const e of node.entries) {
      if ((e.key === "x" || e.key === "y" || e.key === "z") && e.value.kind === "number") {
        res[e.key] = Math.max(1, Math.floor(e.value.value));
      } else {
        return {
          editable: false,
          x: 1,
          y: 1,
          z: 1,
          rawSummary: source.slice(node.span.start, node.span.end),
        };
      }
    }
    return res;
  }
  return {
    editable: false,
    x: 1,
    y: 1,
    z: 1,
    rawSummary: source.slice(node.span.start, node.span.end),
  };
}

function formatAxisRepeats(x: number, y: number, z: number): string | null {
  const parts: string[] = [];
  if (x > 1) parts.push(`x: ${x}`);
  if (y > 1) parts.push(`y: ${y}`);
  if (z > 1) parts.push(`z: ${z}`);
  if (parts.length === 0) return null;
  return `{ ${parts.join(", ")} }`;
}

function scalarText(v: Value): string {
  return typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? String(v) : "";
}

export function createComposer(cb: ComposerCallbacks): ComposerHandle {
  const outlinerEl = $("outliner");
  const inspectorEl = $("inspector");
  const openAddBtn = $<HTMLButtonElement>("open-add-modal");
  const addDialog = $<HTMLDialogElement>("add-dialog");
  const addTabsEl = $("add-tabs");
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
    buildPreviewScene: () => { size: Vec; view: View; blocks: PlacedBlock[] } | null;
  }

  let activeTab: AddTab = "component";
  let currentDoc: DocumentNode | null = null;
  let currentScene: ComposedScene | null = null;
  let selectedIds = new Set<string>();
  let pickedCandidate: AddCandidate | null = null;

  const thumbCache = new Map<string, string>();
  const sceneCache = new Map<string, PreviewScene | null>();
  const metaCache = new Map<string, { size: Vec; blockCount: number; params: string[] }>();

  let renderQueue: Array<{ candidate: AddCandidate; imgBox: HTMLElement }> = [];
  let queueFrame = 0;
  let observer: IntersectionObserver | null = null;

  const inferDocView = (doc: DocumentNode, size: Vec): View => {
    const planes: string[] = [];
    for (const s of doc.slices) {
      const p = s.options?.entries.find((e) => e.key === "plane")?.value;
      if (p?.kind === "ident") planes.push(p.name.toLowerCase());
      else if (p?.kind === "string") planes.push(p.value.toLowerCase());
    }
    return planes.length > 0 && planes.every((p) => p === "xz") && size[1] <= 3 ? "top" : "side";
  };

  const buildSceneForDoc = (
    doc: DocumentNode,
  ): { size: Vec; view: View; blocks: PlacedBlock[]; paramNames: string[] } | null => {
    const composed = composeDocument(doc, {
      resolveSchematic: (path) => resolveLibraryDocument(path, isBlock),
      isBlock,
      isItem,
    });
    if (composed.cells.length === 0) return null;
    for (const placed of composed.cells) {
      const frame = frameOf(placed.cell);
      if (frame) cb.ensureFrame(frame.id, frame.item);
    }
    const view = inferDocView(doc, composed.size);
    const resolved = resolveBlocks(composed.cells, composed.size, view === "top");
    return {
      size: resolved.size,
      view,
      blocks: resolved.blocks,
      paramNames: composed.params.map((p) => p.name),
    };
  };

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

  const getThumbnail = (cand: AddCandidate): string | null => {
    const hit = thumbCache.get(cand.cacheKey);
    if (hit) return hit;
    const preview = getPreviewScene(cand);
    if (!preview) return null;
    const url = cb.renderPreview(preview.size, preview.view, preview.blocks, 160, 120);
    thumbCache.set(cand.cacheKey, url);
    return url;
  };

  function flushThumbQueue() {
    queueFrame = 0;
    const batch = renderQueue.splice(0, 2);
    for (const { candidate, imgBox } of batch) {
      if (!imgBox.isConnected) continue;
      const url = getThumbnail(candidate);
      if (url) {
        const img = document.createElement("img");
        img.src = url;
        img.alt = "";
        imgBox.replaceChildren(img);
      } else {
        imgBox.innerHTML = '<span class="thumb-loading">No preview</span>';
      }
    }
    if (renderQueue.length > 0 && addDialog.open) {
      queueFrame = requestAnimationFrame(flushThumbQueue);
    }
  }

  function enqueueThumb(candidate: AddCandidate, imgBox: HTMLElement) {
    renderQueue.push({ candidate, imgBox });
    if (!queueFrame && addDialog.open) {
      queueFrame = requestAnimationFrame(flushThumbQueue);
    }
  }

  const tabs: Array<[AddTab, string]> = [
    ["component", "Components"],
    ["module", "Modules"],
    ["local", "Slices"],
    ["block", "Blocks"],
  ];
  const tabBtns = new Map<AddTab, HTMLButtonElement>();
  for (const [id, label] of tabs) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = label;
    btn.ariaPressed = String(id === activeTab);
    btn.addEventListener("click", () => {
      activeTab = id;
      for (const [k, b] of tabBtns) b.ariaPressed = String(k === activeTab);
      renderAddGrid();
    });
    tabBtns.set(id, btn);
    addTabsEl.append(btn);
  }

  function nextFreePosition(): [number, number, number] {
    if (!currentScene || currentScene.instances.length === 0) return [0, 0, 0];
    // Place newly inserted component right next to existing scene along +X with 1 block gap.
    const [x, y, z] = currentScene.origin;
    return [x + currentScene.size[0] + 1, y, z];
  }

  function insertTarget(target: string, isLibraryPath: boolean) {
    if (!currentDoc) return;
    const pos = nextFreePosition();
    const isStacked = Boolean(currentDoc.build?.options?.entries.some((e) => e.key === "stack"));
    const optionsText = isStacked ? undefined : `{ at: [${pos[0]}, ${pos[1]}, ${pos[2]}] }`;
    const nextIdx = currentDoc.build
      ? currentDoc.build.items.length
      : currentDoc.slices.length === 1
        ? 1
        : 0;
    const nextSource = addInsertToDocument(cb.getSource(), currentDoc, {
      target,
      isLibraryPath,
      optionsText,
    });
    cb.applySource(nextSource, [nextIdx]);
  }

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

    if (activeTab === "component" || activeTab === "module") {
      const filtered = entries.filter((e) => {
        if (e.tier !== activeTab) return false;
        if (!query) return true;
        return `${e.name} ${e.variant ?? ""} ${e.path} ${e.tags.join(" ")}`
          .toLowerCase()
          .includes(query);
      });
      for (const entry of filtered) {
        const title = entry.variant ? `${entry.name} (${entry.variant})` : entry.name;
        const libDoc = resolveLibraryDocument(entry.path, isBlock);
        list.push({
          cacheKey: `lib:${entry.path}:${entry.text.length}`,
          title,
          subtitle: entry.isLocal ? `${entry.path} · local` : entry.path,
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
      const slices = currentDoc?.slices.filter((s) => s.name) ?? [];
      const subs = currentDoc?.subcomponents ?? [];
      const makeLocalPreview = (name: string) => () => {
        if (!currentDoc) return null;
        const synthetic: DocumentNode = {
          ...currentDoc,
          build: {
            kind: "build",
            items: [
              {
                kind: "insert",
                target: {
                  kind: "string",
                  value: name,
                  span: { start: 0, end: 0, line: 1, col: 1 },
                },
                span: { start: 0, end: 0, line: 1, col: 1 },
              },
            ],
            span: { start: 0, end: 0, line: 1, col: 1 },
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
    renderQueue = [];
    if (observer) observer.disconnect();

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

    const pendingBoxes = new Map<Element, AddCandidate>();
    observer = new IntersectionObserver(
      (obsEntries) => {
        for (const oe of obsEntries) {
          if (!oe.isIntersecting) continue;
          const cand = pendingBoxes.get(oe.target);
          if (!cand) continue;
          pendingBoxes.delete(oe.target);
          observer?.unobserve(oe.target);
          enqueueThumb(cand, oe.target as HTMLElement);
        }
      },
      { root: addGridEl, rootMargin: "120px" },
    );

    const tileButtons: HTMLButtonElement[] = [];
    const tiles = candidates.map((cand) => {
      const tile = document.createElement("button");
      tile.type = "button";
      tile.role = "option";
      tile.className = `add-tile${pickedCandidate?.cacheKey === cand.cacheKey ? " selected" : ""}`;
      tile.ariaSelected = String(pickedCandidate?.cacheKey === cand.cacheKey);
      tile.dataset.target = cand.target;

      const thumbBox = document.createElement("div");
      thumbBox.className = "add-tile-thumb";
      const cached = thumbCache.get(cand.cacheKey);
      if (cached) {
        const img = document.createElement("img");
        img.src = cached;
        img.alt = "";
        thumbBox.append(img);
      } else {
        thumbBox.innerHTML = '<span class="thumb-loading">…</span>';
        pendingBoxes.set(thumbBox, cand);
        observer!.observe(thumbBox);
      }

      const nameEl = document.createElement("span");
      nameEl.className = "add-tile-name";
      nameEl.textContent = cand.title;

      const subEl = document.createElement("span");
      subEl.className = "add-tile-sub";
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
    renderQueue = [];
    if (queueFrame) {
      cancelAnimationFrame(queueFrame);
      queueFrame = 0;
    }
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    addDialog.close();
  }

  function confirmAdd() {
    if (!pickedCandidate) return;
    const { target, isLibraryPath } = pickedCandidate;
    closeAddDialog();
    insertTarget(target, isLibraryPath);
  }

  openAddBtn.addEventListener("click", () => {
    pickedCandidate = null;
    addSearchEl.value = "";
    addDialog.showModal();
    renderAddGrid();
    addSearchEl.focus();
  });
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
  addDialog.addEventListener("cancel", () => {
    renderQueue = [];
    if (observer) observer.disconnect();
  });

  function renderOutliner() {
    if (!currentDoc || !currentScene) {
      outlinerEl.replaceChildren();
      return;
    }

    if (currentScene.instances.length === 0) {
      const empty = document.createElement("div");
      empty.className = "muted empty-hint";
      empty.textContent = "No components placed yet. Add one below.";
      outlinerEl.replaceChildren(empty);
      return;
    }

    const canReorder = Boolean(currentDoc.build);
    const buildItems = currentDoc.build?.items ?? [];

    const rows = currentScene.instances.map((inst, idx) => {
      const row = document.createElement("div");
      row.className = `outliner-row${selectedIds.has(inst.id) ? " selected" : ""}`;
      row.dataset.instanceId = inst.id;

      const labelBtn = document.createElement("button");
      labelBtn.type = "button";
      labelBtn.className = "outliner-select";
      const nameSpan = document.createElement("span");
      nameSpan.className = "outliner-name";
      nameSpan.textContent = inst.target.split("/").pop() ?? inst.target;

      const metaParts: string[] = [];
      if (inst.copyCount === 0) metaParts.push("not placed");
      if (inst.copyCount > 1) metaParts.push(`×${inst.copyCount}`);
      if (inst.astNode.kind === "insert") {
        const deg = readRotateDeg(getOpt(inst.astNode.options, "rotate"));
        if (deg) metaParts.push(`${deg}°`);
        const pos = readLiteralVec3(getOpt(inst.astNode.options, "at"));
        if (pos) metaParts.push(`[${pos.join(",")}]`);
      }
      const metaSpan = document.createElement("span");
      metaSpan.className = "outliner-meta muted";
      metaSpan.textContent = metaParts.join(" ");
      labelBtn.append(nameSpan, metaSpan);
      labelBtn.addEventListener("click", (e) => cb.onSelectInstance(inst.id, e.shiftKey));

      const actions = document.createElement("span");
      actions.className = "outliner-actions";

      if (canReorder) {
        const up = document.createElement("button");
        up.type = "button";
        up.textContent = "↑";
        up.title = "Move up";
        up.disabled = idx === 0;
        up.addEventListener("click", (e) => {
          e.stopPropagation();
          cb.applySource(moveBuildItem(cb.getSource(), currentDoc!, idx, -1), [idx - 1]);
        });

        const down = document.createElement("button");
        down.type = "button";
        down.textContent = "↓";
        down.title = "Move down";
        down.disabled = idx >= buildItems.length - 1;
        down.addEventListener("click", (e) => {
          e.stopPropagation();
          cb.applySource(moveBuildItem(cb.getSource(), currentDoc!, idx, 1), [idx + 1]);
        });

        const dup = document.createElement("button");
        dup.type = "button";
        dup.textContent = "⧉";
        dup.title = "Duplicate";
        dup.addEventListener("click", (e) => {
          e.stopPropagation();
          cb.applySource(duplicateBuildItem(cb.getSource(), inst.astNode.span), [idx + 1]);
        });

        const del = document.createElement("button");
        del.type = "button";
        del.textContent = "✕";
        del.title = "Delete";
        del.className = "danger-btn";
        del.addEventListener("click", (e) => {
          e.stopPropagation();
          cb.applySource(deleteBuildItem(cb.getSource(), inst.astNode.span), []);
        });

        actions.append(up, down, dup, del);
      }

      row.append(labelBtn, actions);
      return row;
    });

    outlinerEl.replaceChildren(...rows);
  }

  function renderMultiInspector(selectedEntries: Array<{ inst: PlacedInstance; idx: number }>) {
    const doc = currentDoc!;
    const src = cb.getSource();
    const wrap = document.createElement("div");
    wrap.className = "inspector-body";

    const header = document.createElement("div");
    header.className = "inspector-title";
    const strong = document.createElement("strong");
    strong.textContent = `${selectedEntries.length} components selected`;
    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.textContent = "Clear";
    clearBtn.addEventListener("click", () => cb.onSelectInstance(null, false));
    header.append(strong, clearBtn);
    wrap.append(header);

    const inserts = selectedEntries
      .map((e) => e.inst.astNode)
      .filter((n): n is InsertNode => n.kind === "insert");
    const indices = selectedEntries.map((e) => e.idx);
    const nonLiteralCount = inserts.filter(
      (ins) => !readLiteralVec3(getOpt(ins.options, "at")),
    ).length;

    // 1. Relative Move (`X`, `Y`, `Z` with -5, -1, +1, +5)
    const moveGroup = document.createElement("div");
    moveGroup.className = "inspector-group";
    const moveLabel = document.createElement("div");
    moveLabel.className = "inspector-label";
    moveLabel.textContent = "Move Selection";
    moveGroup.append(moveLabel);

    const moveGrid = document.createElement("div");
    moveGrid.className = "vec3-grid";
    (["X", "Y", "Z"] as const).forEach((axisLabel, axisIdx) => {
      const row = document.createElement("div");
      row.className = "multi-nudge-row";

      const tag = document.createElement("span");
      tag.className = `axis-tag axis-${axisLabel.toLowerCase()}`;
      tag.textContent = axisLabel;
      row.append(tag);

      for (const step of [-5, -1, 1, 5]) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = step > 0 ? `+${step}` : String(step);
        btn.dataset.multiNudge = `${axisLabel.toLowerCase()}${step > 0 ? "+" : ""}${step}`;
        btn.disabled = inserts.length === 0 || nonLiteralCount === inserts.length;
        btn.addEventListener("click", () => {
          const delta: [number, number, number] = [0, 0, 0];
          delta[axisIdx] = step;
          const res = nudgeInserts(src, inserts, delta);
          cb.applySource(res.text, indices);
        });
        row.append(btn);
      }
      moveGrid.append(row);
    });
    moveGroup.append(moveGrid);

    if (nonLiteralCount > 0) {
      const note = document.createElement("div");
      note.className = "muted empty-hint";
      note.textContent = `${nonLiteralCount} item(s) use a formula position and will not be moved.`;
      moveGroup.append(note);
    }
    wrap.append(moveGroup);

    // 2. Group into Subcomponent
    if (doc.build) {
      const groupSec = document.createElement("div");
      groupSec.className = "inspector-group";
      const groupLabel = document.createElement("div");
      groupLabel.className = "inspector-label";
      groupLabel.textContent = "Group into Subcomponent";

      const groupRow = document.createElement("div");
      groupRow.className = "group-row";
      const nameInput = document.createElement("input");
      nameInput.type = "text";
      nameInput.id = "group-name-input";
      nameInput.value = suggestSubcomponentName(doc, "group");
      nameInput.placeholder = "Subcomponent name";
      nameInput.ariaLabel = "Subcomponent name";

      const groupBtn = document.createElement("button");
      groupBtn.type = "button";
      groupBtn.className = "primary-btn";
      groupBtn.dataset.action = "group-selected";
      groupBtn.textContent = "Group";
      const problem = document.createElement("div");
      problem.className = "error";
      problem.role = "alert";
      groupBtn.addEventListener("click", () => {
        try {
          const res = groupBuildItemsIntoSubcomponent(src, doc, indices, nameInput.value, {
            resolveSchematic: (path) => resolveLibraryDocument(path, isBlock),
            isBlock,
            isItem,
          });
          if (res) cb.applySource(res.text, [res.groupIndex]);
        } catch (error) {
          problem.textContent = error instanceof Error ? error.message : String(error);
        }
      });

      groupRow.append(nameInput, groupBtn);
      groupSec.append(groupLabel, groupRow, problem);
      wrap.append(groupSec);

      // 3. Duplicate & Delete selected
      const actionsSec = document.createElement("div");
      actionsSec.className = "inspector-group";
      const actionsLabel = document.createElement("div");
      actionsLabel.className = "inspector-label";
      actionsLabel.textContent = "Actions";
      const actionsRow = document.createElement("div");
      actionsRow.className = "two-col";

      const dupBtn = document.createElement("button");
      dupBtn.type = "button";
      dupBtn.dataset.action = "duplicate-selected";
      dupBtn.textContent = `Duplicate (${selectedEntries.length})`;
      dupBtn.addEventListener("click", () => {
        const res = duplicateBuildItems(src, doc, indices);
        cb.applySource(res.text, res.newIndices);
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "danger-btn";
      delBtn.dataset.action = "delete-selected";
      delBtn.textContent = `Delete (${selectedEntries.length})`;
      delBtn.addEventListener("click", () => {
        const next = deleteBuildItems(
          src,
          selectedEntries.map((e) => e.inst.astNode.span),
        );
        cb.applySource(next, []);
      });

      actionsRow.append(dupBtn, delBtn);
      actionsSec.append(actionsLabel, actionsRow);
      wrap.append(actionsSec);
    }

    inspectorEl.replaceChildren(wrap);
  }

  function renderInspector() {
    if (!currentDoc || !currentScene || selectedIds.size === 0) {
      inspectorEl.innerHTML =
        '<div class="muted empty-hint">Click a component in 3D or the outliner to edit it. Hold <strong>Shift</strong> to multi-select. Use <strong>Arrow keys</strong> (XZ), <strong>PgUp/PgDn</strong> (Y), and <strong>Delete</strong> while selected.</div>';
      return;
    }

    const selectedEntries = currentScene.instances
      .map((inst, idx) => ({ inst, idx }))
      .filter(({ inst }) => selectedIds.has(inst.id));

    if (selectedEntries.length === 0) {
      inspectorEl.innerHTML = '<div class="muted empty-hint">Select a component to inspect.</div>';
      return;
    }

    if (selectedEntries.length > 1) {
      renderMultiInspector(selectedEntries);
      return;
    }

    const { inst, idx: instIndex } = selectedEntries[0];

    if (inst.astNode.kind !== "insert") {
      inspectorEl.innerHTML = `<div class="muted empty-hint"><strong>${inst.target}</strong> is a slice block. Add a component from the left panel to convert into a composable <code>build:</code>, or edit the grid directly in Source.</div>`;
      return;
    }

    const ins: InsertNode = inst.astNode;
    const src = cb.getSource();
    const wrap = document.createElement("div");
    wrap.className = "inspector-body";

    const header = document.createElement("div");
    header.className = "inspector-title";
    const strong = document.createElement("strong");
    strong.textContent = inst.target;
    const sizeBadge = document.createElement("span");
    sizeBadge.className = "muted";
    const sx = inst.bounds.max[0] - inst.bounds.min[0] + 1;
    const sy = inst.bounds.max[1] - inst.bounds.min[1] + 1;
    const sz = inst.bounds.max[2] - inst.bounds.min[2] + 1;
    sizeBadge.textContent = `${sx}×${sy}×${sz}`;
    header.append(strong, sizeBadge);
    wrap.append(header);

    const mutate = (next: string) => cb.applySource(next, [instIndex]);

    // 1. Position (`at: [x, y, z]`)
    const atExpr = getOpt(ins.options, "at");
    const pos = readLiteralVec3(atExpr);
    const posSection = document.createElement("div");
    posSection.className = "inspector-group";
    const posLabel = document.createElement("div");
    posLabel.className = "inspector-label";
    posLabel.textContent = "Position (at)";
    posSection.append(posLabel);

    if (pos) {
      const grid = document.createElement("div");
      grid.className = "vec3-grid";
      (["X", "Y", "Z"] as const).forEach((axisLabel, axisIdx) => {
        const cell = document.createElement("div");
        cell.className = "axis-control";

        const lbl = document.createElement("span");
        lbl.className = `axis-tag axis-${axisLabel.toLowerCase()}`;
        lbl.textContent = axisLabel;

        const dec = document.createElement("button");
        dec.type = "button";
        dec.textContent = "−";
        dec.dataset.nudge = `${axisLabel.toLowerCase()}-`;

        const input = document.createElement("input");
        input.type = "number";
        input.value = String(pos[axisIdx]);
        input.dataset.atAxis = axisLabel.toLowerCase();

        const inc = document.createElement("button");
        inc.type = "button";
        inc.textContent = "+";
        inc.dataset.nudge = `${axisLabel.toLowerCase()}+`;

        const commit = (val: number) => {
          const next: [number, number, number] = [...pos];
          next[axisIdx] = Math.round(val);
          mutate(setInsertOption(src, ins, "at", `[${next[0]}, ${next[1]}, ${next[2]}]`));
        };
        dec.addEventListener("click", () => commit(pos[axisIdx] - 1));
        inc.addEventListener("click", () => commit(pos[axisIdx] + 1));
        input.addEventListener("change", () => {
          const n = Number(input.value);
          if (Number.isFinite(n)) commit(n);
        });

        cell.append(lbl, dec, input, inc);
        grid.append(cell);
      });
      posSection.append(grid);
    } else if (atExpr) {
      const formula = document.createElement("div");
      formula.className = "formula-pill";
      formula.textContent = `Formula: ${src.slice(atExpr.span.start, atExpr.span.end)}`;
      posSection.append(formula);
    }
    wrap.append(posSection);

    // 2. Transform (`rotate`, `flip`)
    const curRot = readRotateDeg(getOpt(ins.options, "rotate"));
    const curFlips = readFlips(getOpt(ins.options, "flip"));

    const tfGroup = document.createElement("div");
    tfGroup.className = "inspector-group";
    const tfLabel = document.createElement("div");
    tfLabel.className = "inspector-label";
    tfLabel.textContent = `Transform (${curRot}°)`;
    const tfRow = document.createElement("div");
    tfRow.className = "btn-row";

    const rotCcw = document.createElement("button");
    rotCcw.type = "button";
    rotCcw.textContent = "↺ 90°";
    rotCcw.dataset.action = "rotate-ccw";
    rotCcw.addEventListener("click", () => {
      const next = ((curRot + 270) % 360) as 0 | 90 | 180 | 270;
      mutate(setInsertOption(src, ins, "rotate", next === 0 ? null : `${next}cw`));
    });

    const rotCw = document.createElement("button");
    rotCw.type = "button";
    rotCw.textContent = "↻ 90°";
    rotCw.dataset.action = "rotate-cw";
    rotCw.addEventListener("click", () => {
      const next = ((curRot + 90) % 360) as 0 | 90 | 180 | 270;
      mutate(setInsertOption(src, ins, "rotate", next === 0 ? null : `${next}cw`));
    });

    const toggleFlip = (axis: "x" | "z") => {
      const next = new Set(curFlips);
      if (next.has(axis)) next.delete(axis);
      else next.add(axis);
      const arr = [...next];
      const val = arr.length === 0 ? null : arr.length === 1 ? arr[0] : `[${arr.join(", ")}]`;
      mutate(setInsertOption(src, ins, "flip", val));
    };

    const flipX = document.createElement("button");
    flipX.type = "button";
    flipX.textContent = "Flip X";
    flipX.ariaPressed = String(curFlips.has("x"));
    flipX.dataset.action = "flip-x";
    flipX.addEventListener("click", () => toggleFlip("x"));

    const flipZ = document.createElement("button");
    flipZ.type = "button";
    flipZ.textContent = "Flip Z";
    flipZ.ariaPressed = String(curFlips.has("z"));
    flipZ.dataset.action = "flip-z";
    flipZ.addEventListener("click", () => toggleFlip("z"));

    tfRow.append(rotCcw, rotCw, flipX, flipZ);
    tfGroup.append(tfLabel, tfRow);
    wrap.append(tfGroup);

    // 3. Repeat (`repeat: { x, y, z }`)
    const rep = readAxisRepeats(getOpt(ins.options, "repeat"), src);
    const repGroup = document.createElement("div");
    repGroup.className = "inspector-group";
    const repLabel = document.createElement("div");
    repLabel.className = "inspector-label";
    repLabel.textContent = "Repeat";
    repGroup.append(repLabel);

    if (rep.editable) {
      const repGrid = document.createElement("div");
      repGrid.className = "repeat-grid";
      (["x", "y", "z"] as const).forEach((axis) => {
        const lbl = document.createElement("label");
        lbl.className = "compact-field";
        const span = document.createElement("span");
        span.textContent = axis.toUpperCase();
        const input = document.createElement("input");
        input.type = "number";
        input.min = "1";
        input.max = "32";
        input.value = String(rep[axis]);
        input.dataset.repeatAxis = axis;
        input.addEventListener("change", () => {
          const n = Math.max(1, Math.min(32, Math.floor(Number(input.value)) || 1));
          const next = { x: rep.x, y: rep.y, z: rep.z, [axis]: n };
          mutate(setInsertOption(src, ins, "repeat", formatAxisRepeats(next.x, next.y, next.z)));
        });
        lbl.append(span, input);
        repGrid.append(lbl);
      });
      repGroup.append(repGrid);
    } else {
      const pill = document.createElement("div");
      pill.className = "formula-pill";
      pill.textContent = `Custom: ${rep.rawSummary}`;
      repGroup.append(pill);
    }
    wrap.append(repGroup);

    // 4. Overlap (`overlap`, `overlap-mode`)
    const curOverlap = readKeyword(getOpt(ins.options, "overlap"), "error");
    const curMode = readKeyword(getOpt(ins.options, "overlap-mode"), "bounding-box");
    const ovGroup = document.createElement("div");
    ovGroup.className = "inspector-group";
    const ovLabel = document.createElement("div");
    ovLabel.className = "inspector-label";
    ovLabel.textContent = "Overlap";
    const ovGrid = document.createElement("div");
    ovGrid.className = "two-col";

    const policySelect = document.createElement("select");
    policySelect.dataset.field = "overlap";
    for (const opt of ["error", "replace", "keep"]) {
      const o = new Option(opt, opt);
      o.selected = opt === curOverlap;
      policySelect.append(o);
    }
    policySelect.addEventListener("change", () => {
      const v = policySelect.value;
      mutate(setInsertOption(src, ins, "overlap", v === "error" ? null : v));
    });

    const modeSelect = document.createElement("select");
    modeSelect.dataset.field = "overlap-mode";
    for (const opt of ["bounding-box", "non-air"]) {
      const o = new Option(opt, opt);
      o.selected = opt === curMode;
      modeSelect.append(o);
    }
    modeSelect.addEventListener("change", () => {
      const v = modeSelect.value;
      mutate(setInsertOption(src, ins, "overlap-mode", v === "bounding-box" ? null : v));
    });

    ovGrid.append(policySelect, modeSelect);
    ovGroup.append(ovLabel, ovGrid);
    wrap.append(ovGroup);

    // 5. Imported schematic `params:` overrides (if target is a parameterized library schematic)
    const libDoc = resolveLibraryDocument(inst.target, isBlock);
    if (libDoc && libDoc.params.length > 0) {
      const pGroup = document.createElement("div");
      pGroup.className = "inspector-group";
      const pLabel = document.createElement("div");
      pLabel.className = "inspector-label";
      pLabel.textContent = "Component Parameters";
      pGroup.append(pLabel);

      for (const paramDecl of libDoc.params) {
        let defVal: Value = 0;
        try {
          defVal = evalExpr(paramDecl.defaultValue, { vars: {} });
        } catch {
          defVal = 0;
        }
        const curVal = Object.hasOwn(inst.resolvedParams, paramDecl.name)
          ? inst.resolvedParams[paramDecl.name]
          : defVal;

        const row = document.createElement("label");
        row.className = "param-row";
        const nameSpan = document.createElement("span");
        nameSpan.textContent = paramDecl.name;
        const input = document.createElement("input");
        input.type = typeof defVal === "number" ? "number" : "text";
        input.value = scalarText(curVal);
        input.dataset.childParam = paramDecl.name;
        input.addEventListener("change", () => {
          const valText =
            typeof defVal === "number"
              ? String(Number(input.value) || 0)
              : JSON.stringify(input.value);
          mutate(setInsertParam(src, ins, paramDecl.name, valText));
        });
        row.append(nameSpan, input);
        pGroup.append(row);
      }
      wrap.append(pGroup);
    }

    inspectorEl.replaceChildren(wrap);
  }

  addSearchEl.addEventListener("input", renderAddGrid);
  onCatalogChange(() => {
    thumbCache.clear();
    sceneCache.clear();
    metaCache.clear();
    if (addDialog.open) renderAddGrid();
  });

  return {
    sync(doc: DocumentNode, scene: ComposedScene, selectedInstanceIds: Set<string>) {
      currentDoc = doc;
      currentScene = scene;
      selectedIds = new Set(selectedInstanceIds);
      renderOutliner();
      renderInspector();
      if (addDialog.open && activeTab === "local") renderAddGrid();
    },
    clearPreviewCache() {
      thumbCache.clear();
      sceneCache.clear();
      metaCache.clear();
      if (addDialog.open) renderAddGrid();
    },
  };
}
