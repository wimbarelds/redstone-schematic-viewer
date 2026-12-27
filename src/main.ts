import "./style.css";
import { RAILS } from "./carts";
import { createBrowser } from "./browser";
import {
  addCommunity,
  addToLocalLibrary,
  entries,
  findEntry,
  inLibrary,
  isShipped,
  labelsInUse,
  linkPath,
  onCatalogChange,
  removeFromLocalLibrary,
  resolveLibraryDocument,
  savedTexts,
  saveToFile,
  saveToLocalLibrary,
  type Entry,
} from "./catalog";
import { createComposer } from "./composer";
import { attachAutocomplete } from "./editor/autocomplete";
import { createCanvasEditor, type EditorDiagnostic } from "./editor/canvas-editor";
import { FRAMES, frameOf } from "./frames";
import { enableCopy } from "./help";
import { allItemIds, inventoryHtml, isItem, itemIcons } from "./items";
import { describeBlock, showHud } from "./block-hud";
import { createFlight } from "./flight";
import { createLayout } from "./layout";
import { confirmButton, element, escape } from "./elements";
import { exportZip, inferSavePath, normalizeLibPath } from "./local-library";
import {
  account,
  addOnline,
  finishSignIn,
  getShared,
  isOnline,
  refreshLibrary,
  removeAdded,
  removeOnline,
  saveOnline,
} from "./online/account";
import { createAccountDialog } from "./online/dialog";
import { isPath } from "./online/shared";
import { holds, listMaterials } from "./materials";
import { resolveBlocks, type PlacedBlock, type Vec } from "./blocks";
import { kindOf, type View } from "./parser";
import { noteColour } from "./note-marks";
import { createParts, isWithin } from "./parts";
import { createPicker, describeDocument, findPath } from "./picker";
import { createPreviews } from "./previews";
import { parseRoute, schematicHash, type Page } from "./route";
import {
  allBlockIds,
  blockstateProperties,
  blockstateSchema,
  isBlock,
  loadResources,
  loadVanillaTweaksResources,
  type ResourcePack,
} from "./resources";
import { setUpSettings } from "./settings";
import { createTooltip } from "./tooltip";
import { partsOf, type Diagnostic, type DocumentNode, type InsertNode } from "./v2/ast";
import { deleteBuildItems, nudgeInserts } from "./v2/ast-edit";
import { findCaretTarget, findSpanForBlock } from "./v2/caret-target";
import { composeDocument, type ComposedScene, type ResolvedParam } from "./v2/compose";
import type { Value } from "./v2/expr";
import { formatDocument, reorderDocumentSections } from "./v2/format";
import { tokenizeSchematic } from "./v2/highlight";
import { parseDocument } from "./v2/parser";
import { Viewer } from "./viewer";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const source = $<HTMLTextAreaElement>("source");

const scalarText = (v: Value): string =>
  typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? String(v) : "";

const NEW_BUILD_TEMPLATE = `# New build
tier: build

build:
  insert "smooth_stone" { at: [0, 0, 0], repeat: { x: 4, z: 4 } }
`;

/** Chooses initial camera perspective ("top" for flat xz circuits, "side" otherwise). */
function inferView(doc: DocumentNode, size: Vec): View {
  const planes: string[] = [];
  const collectPlane = (bag?: {
    entries: Array<{ key: string; value: { kind: string; name?: string; value?: unknown } }>;
  }) => {
    const entry = bag?.entries.find((e) => e.key === "plane");
    if (!entry) return;
    if (entry.value.kind === "ident" && typeof entry.value.name === "string") {
      planes.push(entry.value.name.toLowerCase());
    } else if (entry.value.kind === "string" && typeof entry.value.value === "string") {
      planes.push(entry.value.value.toLowerCase());
    }
  };
  for (const s of doc.slices) collectPlane(s.options);
  if (doc.build) {
    for (const item of doc.build.items) {
      if (item.kind === "slice") collectPlane(item.options);
    }
  }
  if (planes.length > 0 && planes.every((p) => p === "xz") && size[1] <= 3) return "top";
  return "side";
}

type LayerMode = "all" | "single" | "above" | "below";

async function start() {
  const vtToggle = $<HTMLInputElement>("vt");
  const wantVt = localStorage.getItem("vanilla-tweaks") === "1";
  vtToggle.checked = wantVt;

  let vanillaResources: ResourcePack | undefined;
  let vtResources: ResourcePack | undefined;
  let resources: ResourcePack;
  if (wantVt) {
    try {
      resources = vtResources = await loadVanillaTweaksResources();
    } catch {
      vtToggle.checked = false;
      resources = vanillaResources = await loadResources();
    }
  } else {
    resources = vanillaResources = await loadResources();
  }
  let itemIcon = itemIcons(resources);
  let route: Page = parseRoute(window.location.hash).view;
  let doc: DocumentNode;
  let scene: ComposedScene;
  let currentView: View = "side";
  let allBlocks: PlacedBlock[] = [];
  /** The blocks on show: all of them, or those of the chosen layers and parts. */
  let blocks: PlacedBlock[] = [];
  let layerMode: LayerMode = "all";
  /** The layer that was chosen, counted from 1. The modes that show several include it. */
  let layer = 1;
  const layerSelect = $<HTMLSelectElement>("layer-mode");
  const layerInput = $<HTMLInputElement>("layer");
  let selectedMaterial: string | undefined;
  let blocksByInstance = new Map<string, PlacedBlock[]>();
  let selectedInstanceIds = new Set<string>();
  let paramOverrides: Record<string, Value> = {};
  const paramsBar = $("params-bar");

  const layout = createLayout(
    () => {
      placeMessages();
      editor.refresh();
    },
    () => route === "compose" && selectedInstanceIds.size > 0,
  );
  const viewer = new Viewer($<HTMLCanvasElement>("canvas"), resources, placeOverlay);
  const editor = createCanvasEditor(source);
  attachAutocomplete(editor, () => ({
    doc,
    blockIds: allBlockIds,
    itemIds: allItemIds,
    blockProps: blockstateProperties,
    blockSchema: blockstateSchema,
    libraryEntries: () => entries,
    libraryLabels: labelsInUse,
    resolveLibraryParams: (path) =>
      resolveLibraryDocument(path, isBlock)?.params.map((p) => p.name) ?? [],
    resolveLibraryParts: (path) => {
      const part = resolveLibraryDocument(path, isBlock);
      return part ? partsOf(part) : [];
    },
  }));
  const previewViewer = new Viewer($<HTMLCanvasElement>("add-preview-canvas"), resources);
  previewViewer.enableControls();
  const icons = document.createElement("canvas");
  icons.style.cssText = "position:fixed;left:-9999px";
  icons.width = icons.height = 80;
  document.body.append(icons);
  const iconViewer = new Viewer(icons, resources);
  const iconCache = new Map<string, string>();

  /** Dust and rails are infinitely thin, so seen exactly side-on they are drawn by hand. */
  function thinLines() {
    if (!viewer.flat || currentView !== "side") return "";
    const frontByXY = new Map<string, PlacedBlock>();
    for (const b of blocks) {
      const key = `${b.pos[0]},${b.pos[1]}`;
      const prev = frontByXY.get(key);
      if (!prev || b.pos[2] > prev.pos[2]) frontByXY.set(key, b);
    }
    const front = [...frontByXY.values()];
    const line = (from: Vec, to: Vec, stroke?: string) => {
      const [x1, y1] = viewer.project(from);
      const [x2, y2] = viewer.project(to);
      return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"${stroke ? ` stroke="${stroke}"` : ""}/>`;
    };
    const lines = front
      .filter((b) => b.id === "redstone_wire")
      .map(({ pos: [x, y, z], properties: { west, east, power } }) => {
        const red = +power ? 0.4 + (+power / 15) * 0.6 : 0.3;
        const colour = `rgb(${Math.round(red * 255)} 0 0)`;
        const floor = y + 0.04;
        const from = west === "none" ? x + 0.3 : x;
        const to = east === "none" ? x + 0.7 : x + 1;
        let svg = line([from, floor, z + 0.5], [to, floor, z + 0.5], colour);
        if (west === "up") svg += line([x + 0.04, y, z + 0.5], [x + 0.04, y + 1, z + 0.5], colour);
        if (east === "up") svg += line([x + 0.96, y, z + 0.5], [x + 0.96, y + 1, z + 0.5], colour);
        return svg;
      });
    const rails = front.flatMap(({ pos: [x, y, z], id, properties }) => {
      const rail = properties.rail ?? id;
      if (!RAILS.has(rail)) return [];
      const { shape } = properties;
      const [from, to] = shape === "north_south" ? [x + 0.2, x + 0.8] : [x, x + 1];
      const rise = shape === "ascending_east" ? 1 : shape === "ascending_west" ? -1 : 0;
      const low = y + 0.06;
      return `<g class="${rail}">${line(
        [from, low + (rise < 0 ? 1 : 0), z + 0.5],
        [to, low + (rise > 0 ? 1 : 0), z + 0.5],
      )}</g>`;
    });
    return `<svg class="thin"><g class="redstone_wire">${lines.join("")}</g>${rails.join("")}</svg>`;
  }

  /** The blocks whose notes are on show. */
  let marked: PlacedBlock[] = [];
  /** The note that the pointer is on in the list. */
  let pointedNote: number | undefined;

  /** Frames the blocks with notes, each in the colour of its note. */
  function showMarks() {
    const show = $<HTMLInputElement>("badges").checked;
    const isPointed = (b: PlacedBlock) =>
      pointedNote !== undefined && b.cell.notes.includes(pointedNote);
    marked = blocks.filter(
      (b) => (show && b.cell.notes.length > 0 && b.primarySlice) || isPointed(b),
    );
    viewer.setMarks(
      marked.map((block) => {
        const strong = isPointed(block);
        return { block, strong, colour: noteColour(strong ? pointedNote! : block.cell.notes[0]) };
      }),
      blocks,
    );
  }

  function placeOverlay() {
    const badges = marked.map((block) => {
      const spot = viewer.labelSpot(block);
      if (!spot) return "";
      const { x, y, scale, hidden } = spot;
      const { notes } = block.cell;
      return `<span class="badge${hidden ? " hidden" : ""}" style="left:${x}px;top:${y}px;scale:${scale.toFixed(2)};background:${noteColour(notes[0])}">${notes.join(",")}</span>`;
    });
    $("overlay").innerHTML = thinLines() + badges.join("");
  }

  function highlightNotes(numbers: number[]) {
    for (const node of $("notes").querySelectorAll<HTMLElement>("[data-note]"))
      node.classList.toggle("active", numbers.includes(Number(node.dataset.note)));
  }

  function icon(id: string) {
    let url = iconCache.get(id);
    if (!url) {
      if (FRAMES.has(id)) resources.addFrame(id, "");
      const dirs = kindOf(id)?.dirs ?? "";
      const dir =
        id === "redstone_torch" || id === "lever" || id.endsWith("_button")
          ? "u"
          : dirs.includes("e")
            ? "e"
            : "";
      const dust = id === "redstone_wire";
      const sample = resolveBlocks(
        [
          {
            pos: [0, 0, 0],
            // Powered dust, because unpowered dust is too dark to make out.
            cell: { id, dir, setting: dust ? "*" : "", notes: [], token: "" },
            primarySlice: true,
            instanceId: "",
          },
        ],
        [1, 1, 1],
        dust,
      ).blocks[0];
      url = iconViewer.snapshot(sample.id, sample.properties);
      iconCache.set(id, url);
    }
    return url;
  }

  const tooltip = createTooltip();

  function showNotes(block: PlacedBlock, at: { clientX: number; clientY: number }) {
    const html = block.cell.notes
      .map((n) => {
        const { text, inventory } = scene.notes.get(n) ?? { text: "(not described)" };
        const words = text
          ? `<div class="text"><b style="color:${noteColour(n)}">${n}</b> ${escape(text)}</div>`
          : "";
        return (
          words + (inventory ? inventoryHtml(inventory, itemIcon, block.cell.id === "crafter") : "")
        );
      })
      .join("");
    if (!html) return tooltip.hide();
    // The block can be all around the camera here, so stay clear of the crosshair instead.
    if (viewer.flying) {
      const [left, top] = [at.clientX - 16, at.clientY - 16];
      const crosshair = { left, top, right: left + 32, bottom: top + 32 };
      return tooltip.show(html, crosshair, at.clientX, at.clientY);
    }
    const [x, y, z] = block.pos;
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) =>
      viewer.project([x + (i & 1), y + ((i >> 1) & 1), z + (i >> 2)]),
    );
    const xs = corners.map(([px]) => px);
    const ys = corners.map(([, py]) => py);
    const { left, top } = canvas.getBoundingClientRect();
    const outline = {
      left: left + Math.min(...xs),
      right: left + Math.max(...xs),
      top: top + Math.min(...ys),
      bottom: top + Math.max(...ys),
    };
    tooltip.show(html, outline, at.clientX, at.clientY);
  }

  function renderParamsBar(all: ResolvedParam[]) {
    // A list can only be edited in the source.
    const params = all.filter((p) => !Array.isArray(p.value));
    paramsBar.hidden = params.length === 0;
    if (params.length === 0) {
      paramsBar.replaceChildren();
      return;
    }

    const controls: HTMLElement[] = [];
    for (const p of params) {
      const label = document.createElement("label");
      label.className = "param-control";
      const title = document.createElement("span");
      title.textContent = p.name.replace(/-/g, " ");
      label.append(title);

      if (p.options && p.options.length > 0) {
        const select = document.createElement("select");
        select.dataset.param = p.name;
        for (const optVal of p.options) {
          const str = scalarText(optVal);
          const opt = new Option(str, str);
          opt.selected = optVal === p.value;
          select.append(opt);
        }
        select.addEventListener("change", () => {
          const matched = p.options!.find((o) => scalarText(o) === select.value);
          paramOverrides[p.name] = matched ?? select.value;
          composeAndRender(false);
        });
        label.append(select);
      } else if (typeof p.defaultValue === "boolean") {
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.dataset.param = p.name;
        checkbox.checked = Boolean(p.value);
        checkbox.addEventListener("change", () => {
          paramOverrides[p.name] = checkbox.checked;
          composeAndRender(false);
        });
        label.prepend(checkbox);
      } else if (typeof p.defaultValue === "number") {
        const input = document.createElement("input");
        input.type = "number";
        input.dataset.param = p.name;
        if (p.min !== undefined) input.min = String(p.min);
        if (p.max !== undefined) input.max = String(p.max);
        if (p.step !== undefined) input.step = String(p.step);
        input.value = scalarText(p.value);
        input.addEventListener("input", () => {
          const raw = Number(input.value);
          if (!Number.isFinite(raw)) return;
          let clamped = raw;
          if (p.min !== undefined) clamped = Math.max(p.min, clamped);
          if (p.max !== undefined) clamped = Math.min(p.max, clamped);
          paramOverrides[p.name] = clamped;
          composeAndRender(false);
        });
        label.append(input);
      } else {
        const input = document.createElement("input");
        input.type = "text";
        input.dataset.param = p.name;
        input.value = scalarText(p.value);
        input.addEventListener("input", () => {
          paramOverrides[p.name] = input.value;
          composeAndRender(false);
        });
        label.append(input);
      }
      controls.push(label);
    }
    paramsBar.replaceChildren(...controls);
  }

  // What the caret is on stays selected when the text loses the focus, so that you can look around it.
  let caretSelects = false;

  function syncCaretHighlight() {
    if (document.activeElement === source) caretSelects = true;
    if (!caretSelects || !doc || !scene) {
      editor.setActiveSpan(null);
      viewer.highlightCaret("", []);
      return;
    }
    const target = findCaretTarget(doc, source.selectionStart, allBlocks, scene.instances);
    if (target) {
      editor.setActiveSpan(target.span);
      const shown = target.blocks.filter(onShow);
      viewer.highlightCaret(shown.length ? target.key : "", shown);
    } else {
      editor.setActiveSpan(null);
      viewer.highlightCaret("", []);
    }
  }

  function clearCaretHighlight() {
    caretSelects = false;
    editor.setActiveSpan(null);
    viewer.highlightCaret("", []);
  }

  source.addEventListener("focus", syncCaretHighlight);
  source.addEventListener("click", syncCaretHighlight);
  source.addEventListener("keyup", syncCaretHighlight);
  document.addEventListener("selectionchange", () => {
    if (document.activeElement === source) syncCaretHighlight();
  });

  function updateSelectedOutline() {
    if (route === "compose" && selectedInstanceIds.size > 0) {
      const list: PlacedBlock[] = [];
      for (const id of selectedInstanceIds) {
        const instBlocks = blocksByInstance.get(id);
        if (instBlocks) list.push(...instBlocks);
      }
      const key = `sel:${[...selectedInstanceIds].sort().join(",")}:${list.length}`;
      viewer.selectComponent(key, list);
    } else if (route === "viewer" && selectedMaterial) {
      const id = selectedMaterial;
      const list = blocks.filter((b) => holds(b.cell, id));
      viewer.selectComponent(list.length ? `material:${id}` : "", list);
    } else {
      viewer.selectComponent("", []);
    }
  }

  function selectInstance(instanceId: string | null, additive = false) {
    clearCaretHighlight();
    if (!instanceId) {
      if (!additive) selectedInstanceIds.clear();
    } else if (additive) {
      if (selectedInstanceIds.has(instanceId)) selectedInstanceIds.delete(instanceId);
      else selectedInstanceIds.add(instanceId);
    } else {
      selectedInstanceIds = new Set([instanceId]);
    }
    updateSelectedOutline();
    if (doc && scene) composer.sync(doc, scene, selectedInstanceIds);
    // Keep keyboard focus on the 3D viewport so consecutive Arrow/PageUp/PageDown/Delete shortcuts work.
    if (route === "compose" && selectedInstanceIds.size > 0) {
      canvas.focus({ preventScroll: true });
    }
  }

  const previews = createPreviews({
    render: ({ size, view, blocks }, width, height) =>
      iconViewer.snapshotScene(size, view, blocks, width, height).toDataURL(),
    ensureFrame: (id, item) => {
      resources.addFrame(id, item);
    },
  });
  const browser = createBrowser(
    previews,
    (entry) => {
      window.location.hash = schematicHash(linkPath(entry));
      applyRoute("viewer");
      // Opening it again would only throw away any edits.
      if (entry.key !== picker.shown()?.key) picker.show(entry);
    },
    () => picker.shown(),
  );

  const composer = createComposer({
    getSource: () => source.value,
    applySource: (nextSource, keepSelectionIndices) => {
      source.value = nextSource;
      update(false, keepSelectionIndices);
    },
    onSelectInstance: selectInstance,
    previews,
    setPreviewScene: (preview) => {
      if (!preview) return;
      previewViewer.setBlocks(preview.size, preview.view, preview.blocks);
      previewViewer.resetFramed();
    },
    resetPreviewCamera: () => previewViewer.resetFramed(),
  });

  const inLayers = ([, y]: Vec) => {
    if (route !== "viewer" || layerMode === "all") return true;
    if (layerMode === "above") return y >= layer - 1;
    return layerMode === "below" ? y < layer : y === layer - 1;
  };

  const partsPanel = $("parts");
  const partsButton = $<HTMLButtonElement>("parts-button");
  const parts = createParts({
    tree: $("parts-tree"),
    showAll: $<HTMLButtonElement>("parts-show-all"),
    onChange: () => showChosen(),
    onPoint: (path) => {
      const list = path ? allBlocks.filter((b) => isWithin(b.part, path) && inLayers(b.pos)) : [];
      viewer.highlightComponent(list.length ? `part:${path}` : "", list);
    },
  });
  function openParts(open: boolean) {
    partsPanel.hidden = !open || !parts.useful;
    partsButton.hidden = !parts.useful;
    partsButton.ariaExpanded = String(open);
  }
  partsButton.addEventListener("click", () => {
    const open = Boolean(partsPanel.hidden);
    localStorage.setItem("parts-open", open ? "1" : "0");
    openParts(open);
  });

  const onShow = ({ pos, part }: { pos: Vec; part?: string }) =>
    inLayers(pos) && (route !== "viewer" || parts.shows(part));

  /** Puts the blocks of the chosen layers and parts on show, and lists what they take to build. */
  function showChosen() {
    const height = scene.size[1];
    layer = Math.max(1, Math.min(layer, height));

    $("layers-bar").hidden = height < 2;
    layerSelect.value = layerMode;
    $("layer-stepper").hidden = layerMode === "all";
    layerInput.max = String(height);
    layerInput.value = String(layer);
    $<HTMLButtonElement>("layer-down").disabled = layer === 1;
    $<HTMLButtonElement>("layer-up").disabled = layer === height;
    const [from, to] = [layerMode === "above" ? layer : 1, layerMode === "below" ? layer : height];
    $("layer-text").textContent =
      layerMode === "all"
        ? ""
        : layerMode === "single" || from === to
          ? `of ${height}`
          : `Shows ${from}–${to} of ${height}`;

    tooltip.hide();
    blocks = allBlocks.filter(onShow);
    viewer.setBlocks(scene.size, currentView, blocks);
    showMarks();
    renderMaterials();
    updateSelectedOutline();
    syncCaretHighlight();
  }

  function renderMaterials() {
    const cells = scene.cells.filter(onShow).map(({ cell }) => cell);
    const materials = listMaterials(cells, scene.legend);
    if (!materials.some(({ id }) => id === selectedMaterial)) selectedMaterial = undefined;
    const total = materials.reduce((sum, { count }) => sum + count, 0);
    $("materials-total").textContent =
      `${total.toLocaleString()} ${parts.anyHidden ? "on show" : layerMode === "all" ? "in total" : layerMode === "single" ? "in this layer" : "in these layers"}`;
    $("materials").innerHTML = materials
      .map(({ id, name, symbols, count }) => {
        const stacks = count > 64 ? `, ${Math.floor(count / 64)} × 64 + ${count % 64}` : "";
        return `<button type="button" class="entry${count ? "" : " unused"}" data-material="${escape(id)}" aria-pressed="${id === selectedMaterial}" title="${escape(id)}${stacks}"><img alt="" src="${icon(id)}"><code>${escape(symbols.join(" "))}</code><span>${escape(name)}</span><b>${count.toLocaleString()}</b></button>`;
      })
      .join("");
  }

  $("materials").addEventListener("click", (event) => {
    const entry = (event.target as HTMLElement).closest<HTMLElement>("[data-material]");
    if (!entry) return;
    const id = entry.dataset.material;
    selectedMaterial = id === selectedMaterial ? undefined : id;
    clearCaretHighlight();
    for (const node of $("materials").querySelectorAll<HTMLElement>("[data-material]"))
      node.ariaPressed = String(node.dataset.material === selectedMaterial);
    updateSelectedOutline();
  });
  const materialsSection = $<HTMLDetailsElement>("materials-section");
  materialsSection.open = localStorage.getItem("materials-open") === "1";
  materialsSection.addEventListener("toggle", () => {
    localStorage.setItem("materials-open", materialsSection.open ? "1" : "0");
    if (materialsSection.open || !selectedMaterial) return;
    // An outline would be hard to get rid of with its material out of sight.
    selectedMaterial = undefined;
    renderMaterials();
    updateSelectedOutline();
  });
  layerSelect.addEventListener("change", () => {
    layerMode = layerSelect.value as LayerMode;
    showChosen();
  });
  const goToLayer = (next: number) => {
    layer = next;
    showChosen();
  };
  $("layer-down").addEventListener("click", () => goToLayer(layer - 1));
  $("layer-up").addEventListener("click", () => goToLayer(layer + 1));
  layerInput.addEventListener("input", () => {
    const next = layerInput.valueAsNumber;
    // Not while the number is still being typed.
    if (Number.isInteger(next) && next >= 1 && next <= scene.size[1]) goToLayer(next);
  });
  layerInput.addEventListener("change", () =>
    goToLayer(Math.round(layerInput.valueAsNumber) || layer),
  );

  /** Starts a newly opened schematic with everything on show. */
  function clearViewOptions() {
    layerMode = "all";
    layer = 1;
    parts.clear();
    selectedMaterial = undefined;
  }

  function composeAndRender(rebuildParamControls: boolean, keepSelectionIndices?: number[]) {
    scene = composeDocument(doc, {
      paramOverrides,
      resolveSchematic: (path) => resolveLibraryDocument(path, isBlock),
      isBlock,
      isItem,
    });

    for (const placed of scene.cells) {
      const frame = frameOf(placed.cell);
      if (frame && !resources.addFrame(frame.id, frame.item)) {
        scene.warnings.push({
          message: `${frame.item} has no texture, so its frame is drawn empty.`,
        });
      }
    }

    currentView = inferView(doc, scene.size);
    const resolved = resolveBlocks(scene.cells, scene.size, currentView === "top");
    allBlocks = resolved.blocks;

    // Group placed blocks by owning `build:` instance for exact 3D model silhouette outlines.
    blocksByInstance = new Map();
    for (const b of allBlocks) {
      if (!b.instanceId) continue;
      let list = blocksByInstance.get(b.instanceId);
      if (!list) {
        list = [];
        blocksByInstance.set(b.instanceId, list);
      }
      list.push(b);
    }

    // Maintain or restore selected instances after surgical edits.
    if (keepSelectionIndices !== undefined) {
      selectedInstanceIds = new Set(
        keepSelectionIndices
          .map((idx) => scene.instances[idx]?.id)
          .filter((id): id is string => Boolean(id)),
      );
    } else {
      const validIds = new Set(scene.instances.map((inst) => inst.id));
      for (const id of selectedInstanceIds) {
        if (!validIds.has(id)) selectedInstanceIds.delete(id);
      }
    }
    parts.sync(scene.parts, new Set(allBlocks.map((b) => b.part ?? "")));
    openParts(localStorage.getItem("parts-open") === "1");
    showChosen();
    composer.sync(doc, scene, selectedInstanceIds);

    const tokens = tokenizeSchematic(source.value, { doc, isBlock });
    const editorDiags: EditorDiagnostic[] = [];
    for (const err of scene.errors) {
      if (err.span) {
        editorDiags.push({ start: err.span.start, end: err.span.end, severity: "error" });
      }
    }
    for (const warn of scene.warnings) {
      if (warn.span) {
        editorDiags.push({ start: warn.span.start, end: warn.span.end, severity: "warn" });
      }
    }
    editor.setTokens(tokens, editorDiags);
    syncCaretHighlight();

    if (rebuildParamControls) renderParamsBar(scene.params);
    describeDocument(doc, scene.size, (label) => {
      browser.filterBy(label);
      window.location.hash = "#/browse";
    });
    nameTab();

    const messagesEl = $("messages");
    const hasOrderFix = scene.errors.some((m) => m.fix === "section-order");
    const messageList = (messages: Diagnostic[], severity: "error" | "warn") =>
      [...messages]
        .sort((a, b) => (a.span?.start ?? Infinity) - (b.span?.start ?? Infinity) || 0)
        .map(({ message, span }) =>
          span
            ? `<button type="button" class="${severity}" data-offset="${span.start}" title="Go to this line">${escape(message)}</button>`
            : `<div class="${severity}">${escape(message)}</div>`,
        )
        .join("");
    messagesEl.innerHTML =
      messageList(scene.errors, "error") +
      (hasOrderFix
        ? '<div class="message-actions"><button type="button" class="quick-fix-btn" data-fix="section-order">Fix section order</button></div>'
        : "") +
      messageList(scene.warnings, "warn");
    const fixBtn = messagesEl.querySelector<HTMLButtonElement>('[data-fix="section-order"]');
    fixBtn?.addEventListener("click", () => {
      source.value = reorderDocumentSections(source.value);
      update(false);
    });
    const onCrafters = new Set(
      scene.cells.flatMap(({ cell }) => (cell.id === "crafter" ? cell.notes : [])),
    );
    $("notes").innerHTML = [...scene.notes]
      .sort((a, b) => a[0] - b[0])
      .map(([n, { text, inventory }]) => {
        const slots = inventory ? inventoryHtml(inventory, itemIcon, onCrafters.has(n)) : "";
        return `<b data-note="${n}" style="background:${noteColour(n)}">${n}</b><div data-note="${n}">${slots}${escape(text)}</div>`;
      })
      .join("");
    $("notes-title").hidden = !scene.notes.size;
  }

  function update(resetParams = false, keepSelectionIndices?: number[]) {
    tooltip.hide();
    if (resetParams) paramOverrides = {};
    // Text that was replaced rather than typed leaves the caret at its end.
    if (document.activeElement !== source) caretSelects = false;
    doc = parseDocument(source.value, { isBlock });
    const validNames = new Set(doc.params.map((p) => p.name));
    for (const key of Object.keys(paramOverrides)) {
      if (!validNames.has(key)) delete paramOverrides[key];
    }
    composeAndRender(true, keepSelectionIndices);
  }

  /** Problems show under the source, or with the scene in the Composer or if the source is hidden. */
  function placeMessages() {
    if (route === "viewer" && layout.sourceShown) $("viewer-source-slot").append($("messages"));
    else $("info").after($("messages"));
  }

  function nameTab() {
    const page = route === "browse" ? "Browse" : doc?.title || "Untitled";
    document.title = `${page} · Redstone TextSchematics`;
  }

  // Route handling: `#/` for the Viewer, `#/browse` and `#/compose`
  function applyRoute(next: Page) {
    flight.stop();
    // The Composer selects whole components instead.
    if (next === "compose" && route !== next) caretSelects = false;
    route = next;
    document.body.dataset.route = route;
    $("nav-viewer").ariaCurrent = route === "viewer" ? "page" : null;
    $("nav-browse").ariaCurrent = route === "browse" ? "page" : null;
    $("nav-compose").ariaCurrent = route === "compose" ? "page" : null;
    if (doc) nameTab();
    // At the start there is no schematic yet to mark as the one on show.
    browser.setVisible(route === "browse" && doc !== undefined);
    if (route === "browse") return layout.restore();
    const slot = route === "compose" ? $("compose-source-slot") : $("viewer-source-slot");
    if (editor.element.parentElement !== slot) slot.append(editor.element);
    placeMessages();
    editor.refresh();
    viewer.highlight(null);
    // The Composer always shows every layer and part.
    if (doc && scene) {
      showChosen();
      composer.sync(doc, scene, selectedInstanceIds);
    }
    viewer.draw();
  }

  // The address bar links to the schematic on show, and so does the Viewer tab, which
  // keeps the link while the Composer is open.
  function setLink(hash: string) {
    $<HTMLAnchorElement>("nav-viewer").setAttribute("href", hash);
    // Replaced, not pushed: going Back should not reload a schematic over your edits.
    if (route === "viewer") history.replaceState(null, "", hash);
  }
  const unknownLink = (path: string) =>
    ($("info").textContent = `There is no schematic at "${path}".`);

  const exportZipBtn = $<HTMLButtonElement>("export-zip");
  function refreshExportButton() {
    const count = Object.keys(savedTexts()).length;
    exportZipBtn.textContent = count > 0 ? `Export (${count}) .zip` : "Export (.zip)";
    exportZipBtn.disabled = count === 0;
  }
  refreshExportButton();
  onCatalogChange(refreshExportButton);
  exportZipBtn.addEventListener("click", () => exportZip(savedTexts()));

  const accountDialog = createAccountDialog(() => source.value);

  /** Does something with the library, and says how that went: `done`, or what the work returns. */
  async function manage(work: () => unknown, done?: string) {
    $("info").textContent = "…";
    try {
      const result = await work();
      $("info").textContent = done ?? String(result);
    } catch (error) {
      $("info").textContent = (error as Error).message;
    }
  }

  function placeActions(entry: Entry): HTMLElement[] {
    const { origin, path, by } = entry;
    const button = (text: string, onClick: () => unknown, className = "") => {
      const node = element("button", text, className);
      node.type = "button";
      node.addEventListener("click", onClick);
      return node;
    };
    const say = (text: string) => element("span", text, "muted");
    const copyLink = button("Copy link", () =>
      manage(
        () =>
          navigator.clipboard.writeText(
            location.origin + location.pathname + schematicHash(linkPath(entry)),
          ),
        "The link is copied.",
      ),
    );

    if (origin === "shipped") return [];
    if (origin === "community") {
      const copy = inLibrary(path);
      const add = (text: string, done: string) =>
        button(
          text,
          () => manage(() => (account() ? addOnline(path) : addToLocalLibrary(entry)), done),
          "primary-btn",
        );
      return [
        say(`Shared by ${by}`),
        ...(!copy
          ? [add("Add to your library", "Added to your library.")]
          : copy.text !== entry.text && copy.path.startsWith("@")
            ? [add("Update your copy", "Your copy is up to date.")]
            : [say("· in your library")]),
        copyLink,
      ];
    }
    if (path.startsWith("@")) {
      const remove = () => (origin === "online" ? removeAdded(path) : removeFromLocalLibrary(path));
      return [
        say(`Added from ${by}`),
        copyLink,
        button("Remove from your library", () =>
          manage(remove, "Removed from your library. The text is still here."),
        ),
      ];
    }
    const remove = () => (origin === "online" ? removeOnline(path) : removeFromLocalLibrary(path));
    return [
      say(origin === "online" ? "Yours, online" : "Yours, only in this browser"),
      ...(origin === "online" ? [copyLink] : []),
      confirmButton("Delete", "Really delete?", () =>
        manage(remove, "Deleted. The text is still here, until you open another schematic."),
      ),
    ];
  }

  $("new-build").addEventListener("click", () => {
    source.value = NEW_BUILD_TEMPLATE;
    clearViewOptions();
    selectedInstanceIds.clear();
    picker.move();
    update(true, [0]);
    if (route !== "compose") {
      window.location.hash = "#/compose";
    }
    viewer.reset();
  });

  const saveDialog = $<HTMLDialogElement>("save-dialog");
  const savePathInput = $<HTMLInputElement>("save-path");
  const saveForm = $<HTMLFormElement>("save-form");
  const saveNote = $("save-note");
  const saveConfirm = $<HTMLButtonElement>("save-confirm");
  const savesOnline = () => account() !== undefined && $<HTMLInputElement>("save-online").checked;

  /** What is wrong with the path in the dialog, if anything. */
  function pathProblem(path: string): string | undefined {
    if (path.startsWith("@")) return "Paths that start with @ are for what others made.";
    if (!savesOnline()) return undefined;
    if (!isPath(path)) return "The path should look like components/my-clock or builds/my-farm.";
    if (isShipped(path)) return "A schematic that comes with the app has this path already.";
    return undefined;
  }

  function checkSave() {
    const path = normalizeLibPath(savePathInput.value);
    const problem = path ? pathProblem(path) : undefined;
    const known = findEntry(path);
    const mine =
      known && (known.origin === "browser" || (savesOnline() && known.origin === "online"));
    const verb = known?.key === picker.shown()?.key ? "updates" : "replaces";
    saveNote.textContent = problem ?? (mine ? `This ${verb} your "${known.name}".` : "");
    saveNote.classList.toggle("error", problem !== undefined);
    saveConfirm.disabled = !path || problem !== undefined;
  }

  /** The schematic on show, if you made it. */
  function shownAsMine() {
    const shown = picker.shown();
    const mine =
      shown && !shown.path.startsWith("@") && ["online", "browser"].includes(shown.origin);
    return mine ? shown : undefined;
  }

  function askWhereToSave() {
    let path = shownAsMine()?.path ?? inferSavePath(source.value);
    if (account() && isShipped(path)) path += "-2";
    savePathInput.value = path;
    $("save-places").hidden = !account();
    $("save-hint").hidden = account() !== undefined || !isOnline;
    $<HTMLInputElement>("save-online").checked = true;
    checkSave();
    saveDialog.showModal();
    savePathInput.select();
  }
  $("save-local").addEventListener("click", askWhereToSave);
  saveForm.addEventListener("input", checkSave);
  $("save-sign-in").addEventListener("click", () => {
    saveDialog.close();
    accountDialog.show();
  });
  $("save-cancel").addEventListener("click", () => saveDialog.close());
  saveDialog.addEventListener("click", (event) => {
    if (event.target === saveDialog) saveDialog.close();
  });

  /** Saves to your library, and returns what to say about it. */
  async function save(path: string, text: string, online: boolean) {
    if (online) {
      await saveOnline(path, text);
      // It would hide the one online.
      removeFromLocalLibrary(path);
    } else saveToLocalLibrary(path, text);
    picker.move(findEntry(path));
    return online
      ? `Saved "${path}" online. The link in the address bar works for everyone.`
      : `Saved "${path}" in this browser.`;
  }

  // Ctrl+S saves to where the schematic came from, and asks where to if you cannot change it there.
  window.addEventListener("keydown", (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
    if (event.key.toLowerCase() !== "s") return;
    // Also without anything to save, as the browser would save the page.
    event.preventDefault();
    if (event.repeat || route === "browse" || document.querySelector("dialog[open]")) return;
    const text = source.value;
    const shown = picker.shown();
    const mine = shownAsMine();
    if (import.meta.env.DEV && shown?.origin === "shipped") {
      void manage(() => saveToFile(shown.path, text), `Saved to schematics/${shown.path}.txt.`);
    } else if (mine) {
      void manage(() => save(mine.path, text, mine.origin === "online"));
    } else askWhereToSave();
  });

  saveForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const path = normalizeLibPath(savePathInput.value);
    if (!path || pathProblem(path)) return checkSave();
    saveConfirm.disabled = true;
    try {
      $("info").textContent = await save(path, source.value, savesOnline());
    } catch (error) {
      saveNote.textContent = (error as Error).message;
      saveNote.classList.add("error");
      saveConfirm.disabled = false;
      return;
    }
    saveDialog.close();
  });

  // Hovering outlines the component's non-air voxel shell (in Composer) or block (in Viewer),
  // and clicking in Composer selects the owning component!
  const canvas = $("canvas");
  let downPos: [number, number] | null = null;

  canvas.addEventListener("pointerdown", (event) => {
    tooltip.hide();
    // Focus the 3D canvas so keyboard shortcuts (Arrows, PgUp/PgDn, Delete) work immediately.
    canvas.focus({ preventScroll: true });
    if (event.button === 0) downPos = [event.clientX, event.clientY];
  });

  canvas.addEventListener("pointerup", (event) => {
    if (viewer.flying) return void (downPos = null);
    if (!downPos || event.button !== 0) {
      downPos = null;
      return;
    }
    const dist = Math.hypot(event.clientX - downPos[0], event.clientY - downPos[1]);
    downPos = null;
    if (dist >= 5) return;

    const block = pick(event.offsetX, event.offsetY);

    if (route === "compose") {
      selectInstance(block?.instanceId ?? null, event.shiftKey);
      if (block) {
        const span = findSpanForBlock(block, scene.instances, true);
        if (span) {
          source.setSelectionRange(span.start, span.start);
          editor.scrollToOffset(span.start);
          editor.setActiveSpan(span);
        }
      } else {
        editor.setActiveSpan(null);
      }
      return;
    }

    // Viewer mode: jump caret directly to the clicked block's cell (or placing `insert`).
    if (!block) return clearCaretHighlight();
    const span = findSpanForBlock(block, scene.instances, false);
    if (!span) return;
    // For slice cells with trailing note numbers (e.g. `Bt:u 1`), land right after the block token.
    const caretPos = block.provenance?.cellSpan
      ? span.start + (source.value.slice(span.start, span.end).match(/^\S+/)?.[0].length ?? 0)
      : span.start;
    source.focus({ preventScroll: true });
    source.setSelectionRange(caretPos, caretPos);
    editor.scrollToOffset(caretPos);
    syncCaretHighlight();
  });

  canvas.addEventListener("pointermove", (event) => {
    if (viewer.flying) return;
    if (event.buttons) return tooltip.hide();
    pointAt(pick(event.offsetX, event.offsetY), event);
  });

  /** The block at a place on the canvas. Any block can be selected in the Composer, also one that is see-through. */
  const pick = (x: number, y: number) =>
    viewer.pick(
      x,
      y,
      route === "compose" ? blocks : blocks.filter(({ cell }) => cell.interactive !== false),
    );

  /** Outlines and describes the block under the pointer, or under the crosshair. */
  function pointAt(block: PlacedBlock | undefined, at: { clientX: number; clientY: number }) {
    if (route === "compose") {
      const instId = block?.instanceId ?? "";
      if (instId && !selectedInstanceIds.has(instId)) {
        const list = blocksByInstance.get(instId) ?? [];
        viewer.highlightComponent(`hov:${instId}:${list.length}`, list);
      } else {
        viewer.highlightComponent("", []);
      }
    } else {
      viewer.highlight(block ?? null);
    }

    highlightNotes(block?.cell.notes ?? []);
    if (block) showNotes(block, at);
    else tooltip.hide();
    const inst = route === "compose" && scene.instances.find(({ id }) => id === block?.instanceId);
    showHud($("block-hud"), block ? describeBlock(block, inst ? inst.target : undefined) : []);
  }

  canvas.addEventListener("wheel", tooltip.hide, { passive: true });
  canvas.addEventListener("pointerleave", () => {
    if (viewer.flying) return;
    tooltip.hide();
    viewer.highlight(null);
    highlightNotes([]);
    showHud($("block-hud"), []);
    // Whatever it said has been read by now.
    $("info").textContent = "";
  });

  // Composer keyboard shortcuts: Arrow keys (camera-aligned XZ), PageUp/PageDown (Y), Delete, Escape.
  // Hold Shift with Arrow/PageUp/PageDown to move by 5 blocks.
  window.addEventListener("keydown", (event) => {
    if (route !== "compose" || selectedInstanceIds.size === 0) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable)
    ) {
      return;
    }
    if (saveDialog.open || $<HTMLDialogElement>("add-dialog").open) return;

    const selectedEntries = scene.instances
      .map((inst, idx) => ({ inst, idx }))
      .filter(({ inst }) => selectedInstanceIds.has(inst.id));
    if (selectedEntries.length === 0) return;

    if (event.key === "Escape") {
      selectInstance(null, false);
      return;
    }

    if (event.key === "Delete") {
      if (!doc.build) return;
      event.preventDefault();
      const next = deleteBuildItems(
        source.value,
        selectedEntries.map((e) => e.inst.astNode.span),
      );
      source.value = next;
      update(false, []);
      if (document.activeElement === source) source.blur();
      return;
    }

    const step = event.shiftKey ? 5 : 1;
    let delta: [number, number, number] | null = null;

    if (event.key === "PageUp") {
      delta = [0, step, 0];
    } else if (event.key === "PageDown") {
      delta = [0, -step, 0];
    } else if (
      event.key === "ArrowLeft" ||
      event.key === "ArrowRight" ||
      event.key === "ArrowUp" ||
      event.key === "ArrowDown"
    ) {
      // Snap screen-right and screen-forward to the nearest world XZ cardinal axis
      // (matches default view: Right=+X, Left=-X, Up=-Z, Down=+Z, and stays intuitive when orbited).
      const yaw = viewer.cameraYaw;
      const cos = Math.cos(yaw);
      const sin = Math.sin(yaw);
      const rightX = Math.abs(cos) >= Math.abs(sin) ? Math.sign(cos) || 1 : 0;
      const rightZ = Math.abs(cos) >= Math.abs(sin) ? 0 : Math.sign(sin) || 1;
      const fwdX = rightZ;
      const fwdZ = -rightX;

      if (event.key === "ArrowRight") delta = [rightX * step, 0, rightZ * step];
      else if (event.key === "ArrowLeft") delta = [-rightX * step, 0, -rightZ * step];
      else if (event.key === "ArrowUp") delta = [fwdX * step, 0, fwdZ * step];
      else delta = [-fwdX * step, 0, -fwdZ * step];
    }

    if (!delta) return;
    const inserts = selectedEntries
      .map((e) => e.inst.astNode)
      .filter((n): n is InsertNode => n.kind === "insert");
    if (inserts.length === 0) return;

    event.preventDefault();
    const res = nudgeInserts(source.value, inserts, delta);
    if (res.text !== source.value) {
      source.value = res.text;
      update(
        false,
        selectedEntries.map((e) => e.idx),
      );
      if (document.activeElement === source) source.blur();
    }
  });

  source.addEventListener("input", () => update(false));
  $("messages").addEventListener("click", (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-offset]");
    if (!target) return;
    const offset = Number(target.dataset.offset);
    if (route === "viewer") layout.showSource();
    source.focus();
    source.setSelectionRange(offset, offset);
    editor.scrollToOffset(offset);
    syncCaretHighlight();
  });
  const doFormat = () => {
    const formatted = formatDocument(source.value);
    if (formatted !== source.value) {
      source.value = formatted;
      update(false);
    }
  };
  $("format").addEventListener("click", doFormat);
  $("format-compose").addEventListener("click", doFormat);

  $("angle").addEventListener("click", () => viewer.reset());
  const stageClasses = $("stage").classList;
  function describeCamera() {
    $("flat").ariaPressed = String(viewer.flat);
    $("fly").ariaPressed = String(viewer.flying);
    $("flight").hidden = !viewer.flying;
    stageClasses.toggle("flying", viewer.flying);
    if (viewer.flying || window.matchMedia("(hover: none)").matches) return;
    // Until a block takes its place.
    const moves = viewer.flat ? ["Drag to pan"] : ["Drag to orbit", "Shift + drag to pan"];
    const lines = ["Point at a block for details", ...moves, "Scroll to zoom"];
    showHud(
      $("block-hud"),
      lines.map((value) => ({ value })),
    );
  }
  $("flat").addEventListener("click", () => {
    viewer.setFlat(!viewer.flat);
    describeCamera();
  });

  let speedTimer = 0;
  const flight = createFlight(viewer, $<HTMLCanvasElement>("canvas"), {
    onChange(flying) {
      $("flight-hint").classList.remove("done");
      $("flight-speed").classList.add("done");
      describeCamera();
      if (!flying) pointAt(undefined, { clientX: 0, clientY: 0 });
    },
    onFirstMove: () => $("flight-hint").classList.add("done"),
    onStep() {
      const { left, top, width, height } = canvas.getBoundingClientRect();
      const at = { clientX: left + width / 2, clientY: top + height / 2 };
      pointAt(pick(width / 2, height / 2), at);
    },
    onSpeed(speed) {
      $("flight-speed").textContent = `${speed.toFixed(speed < 10 ? 1 : 0)} blocks per second`;
      $("flight-speed").classList.remove("done");
      clearTimeout(speedTimer);
      speedTimer = window.setTimeout(() => $("flight-speed").classList.add("done"), 1000);
    },
  });
  // Keeps the focus on the scene, which flying needs, so that this button can stop it too.
  $("fly").addEventListener("mousedown", (event) => event.preventDefault());
  $("fly").addEventListener("click", flight.toggle);
  setUpSettings({
    onHoverStyle: (style, width) => viewer.setHoverStyle(style, width),
    onNotes: showMarks,
    onHitboxes: (show) => viewer.setHitboxes(show),
  });
  const pointAtNote = (event: PointerEvent) => {
    const row = (event.target as HTMLElement).closest<HTMLElement>("[data-note]");
    const note = event.type === "pointerleave" || !row ? undefined : Number(row.dataset.note);
    if (note === pointedNote) return;
    pointedNote = note;
    highlightNotes(note === undefined ? [] : [note]);
    showMarks();
  };
  $("notes").addEventListener("pointerover", pointAtNote);
  $("notes").addEventListener("pointerleave", pointAtNote);
  vtToggle.addEventListener("change", async () => {
    const useVt = vtToggle.checked;
    vtToggle.disabled = true;
    try {
      resources = useVt
        ? (vtResources ??= await loadVanillaTweaksResources())
        : (vanillaResources ??= await loadResources());
      localStorage.setItem("vanilla-tweaks", useVt ? "1" : "0");
      for (const placed of scene?.cells ?? []) {
        const frame = frameOf(placed.cell);
        if (frame) resources.addFrame(frame.id, frame.item);
      }
      viewer.setResources(resources);
      previewViewer.setResources(resources);
      iconViewer.setResources(resources);
      iconCache.clear();
      previews.clear();
      composer.clearPreviewCache();
      itemIcon = itemIcons(resources);
      composeAndRender(false);
    } catch (error) {
      vtToggle.checked = !useVt;
      $("info").textContent = error instanceof Error ? error.message : String(error);
    } finally {
      vtToggle.disabled = false;
    }
  });

  $("info").textContent = "";
  describeCamera();
  viewer.enableControls();
  applyRoute(route);
  const back = await finishSignIn();
  const asked = parseRoute(window.location.hash).path;
  const found = asked === undefined ? undefined : await findShared(asked);
  // A visit without a link keeps a clean address until a schematic is picked.
  let linking = found !== undefined;
  const picker = createPicker(
    {
      onPick(entry) {
        source.value = entry.text;
        clearViewOptions();
        if (linking) setLink(schematicHash(linkPath(entry)));
        linking = true;
        selectedInstanceIds.clear();
        update(true);
        viewer.reset();
      },
      onMove: (entry) => setLink(schematicHash(entry && linkPath(entry))),
      editorText: () => source.value,
      actions: placeActions,
    },
    found,
  );
  // Signing in leads back to the page it started from.
  applyRoute(parseRoute(window.location.hash).view);
  if (asked !== undefined && !found) {
    setLink("#/");
    unknownLink(asked);
  }
  if (back?.text !== undefined && back.text !== source.value) {
    source.value = back.text;
    update(true);
  }
  if (back?.problem) accountDialog.show(back.problem);
  else if (back && account()) $("info").textContent = `Signed in as ${account()!.user.name}.`;
  // The library from the last visit is there already, so a server that is away does no harm.
  else if (account()) refreshLibrary().catch(console.warn);

  /** Finds what a link leads to, which may be something that somebody else shares. */
  async function findShared(path: string): Promise<Entry | undefined> {
    const known = findPath(path);
    if (known || !isOnline || !path.startsWith("@")) return known;
    try {
      return addCommunity(await getShared(path))[0];
    } catch (error) {
      console.warn(error);
      return undefined;
    }
  }

  window.addEventListener("hashchange", async () => {
    const { hash } = window.location;
    const { view, path } = parseRoute(hash);
    applyRoute(view);
    const shown = picker.shown();
    if (view !== "viewer" || (shown && path === linkPath(shown))) return;
    // Going back to an address without a link does not bring back what was shown then.
    if (path === undefined) return setLink($("nav-viewer").getAttribute("href")!);
    const entry = await findShared(path);
    if (hash !== window.location.hash) return;
    if (entry) return picker.show(entry);
    history.replaceState(null, "", $<HTMLAnchorElement>("nav-viewer").getAttribute("href"));
    unknownLink(path);
  });
}

enableCopy($("help"), $<HTMLButtonElement>("copy-help"));

start().catch((error: Error) => {
  console.error(error);
  $("info").textContent = error.message;
});
