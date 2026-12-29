import { RAILS } from "./minecraft/models/carts";
import { createBrowser } from "./browse/browser";
import {
  addCommunity,
  addToLocalLibrary,
  entries,
  findEntry,
  findImported,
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
} from "./library/catalog";
import { createComposer } from "./composer/composer";
import { attachAutocomplete } from "./editor/autocomplete";
import type { CompletionContext } from "./language/completions";
import { createCanvasEditor, type EditorDiagnostic } from "./editor/canvas-editor";
import { applyChanges, caret, replaceText, type Change } from "./editor/edits";
import { attachKeys } from "./editor/keys";
import { attachLinks, describeDefinition, describeMention, type Hint } from "./editor/links";
import { createNavigation } from "./editor/navigation";
import { createRename } from "./editor/rename";
import { frameOf } from "./minecraft/models/frames";
import { setUpHelp } from "./panels/help";
import { allItemIds, isItem, itemIcons, itemOfBlock } from "./minecraft/items";
import { readId } from "./minecraft/titles";
import { inventoryHtml, passengersHtml } from "./panels/inventory";
import { describeBlock, showHud } from "./panels/block-hud";
import { createFlight } from "./scene/flight";
import { createLayout } from "./ui/layout";
import { drawPicturesLater } from "./ui/pictures";
import { confirmButton, element, escape } from "./ui/elements";
import { exportZip, inferSavePath, normalizeLibPath } from "./library/local-library";
import {
  account,
  addOnline,
  finishSignIn,
  getShared,
  isOnline,
  isSigningIn,
  refreshLibrary,
  removeAdded,
  removeOnline,
  saveOnline,
} from "./online/account";
import { createAccountDialog } from "./online/dialog";
import { isPath } from "./online/shared";
import { holds, listMaterials } from "./minecraft/materials";
import { resolveBlocks, type PlacedBlock, type Vec } from "./minecraft/blocks";
import { kindOf, type Cell, type Note, type View } from "./language/cell";
import { boatOf, headOf } from "./minecraft/models/mobs";
import { noteColour, notesToMark } from "./scene/note-marks";
import { createParts, isWithin, uncover } from "./panels/parts";
import { createPicker, describeDocument, findPath } from "./panels/picker";
import { createStatus } from "./panels/status";
import { createPreviews } from "./scene/previews";
import {
  addressOf,
  currentAddress,
  goTo,
  onNavigate,
  parseRoute,
  schematicAddress,
  setUpRoutes,
  type Page,
} from "./ui/route";
import {
  allBlockIds,
  blockstateProperties,
  blockstateSchema,
  isBlock,
  loadResources,
  loadVanillaTweaksResources,
  type ResourcePack,
} from "./minecraft/resources";
import { setUpSettings } from "./panels/settings";
import { createTabs } from "./ui/tabs";
import { createTooltip } from "./ui/tooltip";
import { partsOf, type Diagnostic, type DocumentNode, type InsertNode } from "./language/ast";
import { deleteBuildItems, nudgeInserts } from "./language/ast-edit";
import { findCaretTarget, findSpanForBlock } from "./language/caret-target";
import { composeDocument, type ComposedScene, type ResolvedParam } from "./language/compose";
import { describeValue, type Value } from "./language/expr";
import { formatDocument, reorderDocumentSections } from "./language/format";
import { tokenizeSchematic } from "./language/highlight";
import { BLOCK_ALIASES, parseDocument } from "./language/parser";
import {
  findReferences,
  readNames,
  referenceAt,
  renameDefinition,
  sameDefinition,
  type Definition,
  type Mention,
  type Reference,
} from "./language/references";
import { Viewer, type OutlineBlock } from "./scene/viewer";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const source = $<HTMLTextAreaElement>("source");

const scalarText = (v: Value): string =>
  typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? String(v) : "";

/** A value as it is written in a schematic, but for the quotes. */
const writtenValue = (v: Value): string =>
  Array.isArray(v) ? `[${v.map(writtenValue).join(", ")}]` : scalarText(v) || describeValue(v);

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
  for (const s of [...doc.slices, ...doc.shapes]) collectPlane(s.options);
  if (doc.build) {
    for (const item of doc.build.items) {
      if (item.kind !== "insert") collectPlane(item.options);
    }
  }
  if (planes.length > 0 && planes.every((p) => p === "xz") && size[1] <= 3) return "top";
  return "side";
}

/** A schematic that takes longer than this to compose and show, in ms, follows the text after a pause in the typing. */
const SLOW = 30;
/** How long that pause is, in ms. */
const PAUSE = 250;

type LayerMode = "all" | "single" | "above" | "below";

/** What was open in this tab, as the address cannot always tell. */
const OPEN_KEY = "open-schematic";
const recallOpen = () => sessionStorage.getItem(OPEN_KEY) ?? undefined;
function rememberOpen(entry?: Entry) {
  if (entry) sessionStorage.setItem(OPEN_KEY, entry.path);
  else sessionStorage.removeItem(OPEN_KEY);
}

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
  let route: Page = parseRoute().view;
  let doc: DocumentNode;
  let scene: ComposedScene;
  let currentView: View = "side";
  /** The page that the scene was last put on show for. The Composer shows more of it than the Viewer. */
  let shownFor: Page | undefined;
  /** The blocks when all parts are on show. */
  let builtBlocks: PlacedBlock[] = [];
  /** The same, but with what hidden parts were covering instead of the blocks of these parts. */
  let allBlocks: PlacedBlock[] = [];
  /** What those blocks are made from. */
  let sceneCells: ComposedScene["cells"] = [];
  /** The blocks on show: all of them, or those of the chosen layers and parts. */
  let blocks: PlacedBlock[] = [];
  let layerMode: LayerMode = "all";
  /** The layer that was chosen, which is its height. The modes that show several include it. */
  let layer = 0;
  const layerSelect = $<HTMLSelectElement>("layer-mode");
  const layerInput = $<HTMLInputElement>("layer");
  let selectedMaterial: string | undefined;
  let blocksByInstance = new Map<string, PlacedBlock[]>();
  let selectedInstanceIds = new Set<string>();
  let paramOverrides: Record<string, Value> = {};
  const paramsBar = $("params-bar");
  const status = createStatus($("info"));

  const layout = createLayout(
    () => {
      placeMessages();
      editor.refresh();
    },
    () => route === "compose" && selectedInstanceIds.size > 0,
  );
  const viewer = new Viewer($<HTMLCanvasElement>("canvas"), resources, placeOverlay);
  const editor = createCanvasEditor(source);
  const iconOf = (written: string) => {
    const item = readId(written);
    return typeof item === "string" ? "" : itemIcon(item.id, item.potion);
  };
  /** The picture that an image asks for. */
  const picture = ({ dataset }: HTMLImageElement) =>
    dataset.item ? iconOf(dataset.item) : icon(BLOCK_ALIASES[dataset.icon!] ?? dataset.icon!);
  const suggestions = (): Omit<CompletionContext, "explicit"> => ({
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
  });
  attachAutocomplete(editor, suggestions, picture);
  attachKeys(editor);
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

  /** The blocks whose notes are on show, and which of their notes. */
  let marked: Array<{ block: PlacedBlock; notes: number[] }> = [];
  /** The notes that the pointer is on in the list: several, if they share a number. */
  let pointedNotes: number[] = [];

  /** Notes that are the same but for what is in the block share the number of the first. */
  function shownNumber(number: number) {
    const first = scene.notes.get(number)?.first;
    if (first) for (const [n, note] of scene.notes) if (note === first) return n;
    return number;
  }

  /** Frames the blocks with notes, each in the colour of its note. */
  function showMarks() {
    const show = $<HTMLInputElement>("badges").checked;
    const textOf = (n: number) => scene.notes.get(n)?.text;
    marked = blocks
      .map((block) => {
        const all = show && block.primarySlice;
        return {
          block,
          notes: notesToMark(block.cell.notes, { textOf, all, pointed: pointedNotes }),
        };
      })
      .filter(({ notes }) => notes.length > 0);
    viewer.setMarks(
      marked.map(({ block, notes }) => {
        const pointed = notes.find((n) => pointedNotes.includes(n));
        const colour = noteColour(shownNumber(pointed ?? notes[0]));
        return { block, strong: pointed !== undefined, colour };
      }),
      blocks,
    );
  }

  function placeOverlay() {
    const badges = marked.map(({ block, notes: numbers }) => {
      const spot = viewer.labelSpot(block);
      if (!spot) return "";
      const { x, y, scale, hidden } = spot;
      const notes = numbers.map(shownNumber);
      return `<span class="badge${hidden ? " hidden" : ""}" style="left:${x}px;top:${y}px;scale:${scale.toFixed(2)};background:${noteColour(notes[0])}">${notes.join(",")}</span>`;
    });
    $("overlay").innerHTML = thinLines() + badges.join("");
  }

  function highlightNotes(numbers: number[]) {
    for (const node of $("notes").querySelectorAll<HTMLElement>("[data-note]"))
      node.classList.toggle(
        "active",
        node.dataset.note!.split(" ").some((n) => numbers.includes(Number(n))),
      );
  }

  const headIcon = (mob: string) => icon(mob, headOf(mob));

  /** A block as it looks in an inventory, or as it looks when placed if it has no item. */
  function icon(id: string, more: Record<string, string> = {}) {
    const key = [id, ...Object.keys(more)].join();
    let url = iconCache.get(key);
    if (url) return url;
    const item = itemOfBlock(id);
    if (item) url = itemIcon(item);
    else {
      // Anything else that can turn, such as a head, is seen from the front when it faces south.
      const dirs = kindOf(id)?.dirs ?? "s";
      const dir = dirs.includes("e") ? "e" : dirs === "s" ? "s" : "";
      const sample = resolveBlocks(
        [
          {
            pos: [0, 0, 0],
            cell: { id, dir, setting: "", notes: [], token: "" },
            primarySlice: true,
            instanceId: "",
          },
        ],
        [1, 1, 1],
      ).blocks[0];
      url = iconViewer.snapshot(sample.id, { ...sample.properties, ...more });
    }
    iconCache.set(key, url);
    return url;
  }

  const tooltip = createTooltip();
  const resolveSchematic = (path: string) => resolveLibraryDocument(path, isBlock);

  let names: { of?: DocumentNode; references: Reference[]; mentions: Mention[] } = {
    references: [],
    mentions: [],
  };
  /** The name at an offset of the text, if it is one with a definition. */
  function nameAt(offset: number) {
    if (!doc) return undefined;
    if (names.of !== doc) names = { of: doc, ...readNames(doc, resolveSchematic) };
    return referenceAt(names.references, offset);
  }

  /** What there is to say about the text at an offset. */
  function hintAt(offset: number): Hint | undefined {
    const at = nameAt(offset);
    if (at) {
      const { start, end, definition, declares } = at;
      const uses = declares
        ? names.references.filter((ref) => sameDefinition(ref.definition, definition)).length - 1
        : undefined;
      const home = definition.path === undefined ? doc : resolveSchematic(definition.path);
      const options = { doc: home, isBlock };
      const html = describeDefinition(definition, options, valueNow(definition), uses);
      return { start, end, html, opens: declares ? undefined : definition };
    }
    const mention = referenceAt(names.mentions, offset);
    const html = mention && describeMention(mention, { isBlock, isItem, icon, itemIcon });
    return html ? { start: mention.start, end: mention.end, html } : undefined;
  }

  /** The value of a param or derived value of the document itself, with what the controls set it to. */
  function valueNow({ kind, name, path, within }: Definition): string | undefined {
    if (path || within || !scene) return undefined;
    const value =
      kind === "param"
        ? scene.params.find((p) => p.name === name)?.value
        : kind === "derived"
          ? scene.derived[name]
          : undefined;
    return value === undefined ? undefined : writtenValue(value);
  }

  const rename = createRename(editor);
  source.addEventListener("keydown", (event) => {
    if (event.key !== "F2" || event.defaultPrevented) return;
    event.preventDefault();
    const at = nameAt(source.selectionStart);
    if (!at) return status.fail("There is no name here that can be renamed.");
    const { definition } = at;
    const { name, path } = definition;
    rename({
      at,
      name,
      refused: path && `"${name}" is from ${path}, so it can only be renamed there.`,
      apply(next, isTrial) {
        const result = renameDefinition(doc, definition, next, isBlock, resolveSchematic);
        if ("problem" in result) return result.problem;
        if (!isTrial) applyRename(at, result.changes);
        return undefined;
      },
    });
  });

  function applyRename(at: Reference, changes: Change[]) {
    const text = source.value;
    const renamed = applyChanges(text, changes);
    // Slices that were lined up stay that way with a longer or shorter symbol.
    const next = formatDocument(text) === text ? formatDocument(renamed) : renamed;
    // The same names are there, in the same order.
    const nth = names.references.indexOf(at);
    const start = findReferences(parseDocument(next, { isBlock }), resolveSchematic)[nth].start;
    editor.edit({ changes: replaceText(text, next, []).changes, selections: [caret(start)] });
  }

  /** What is in the editor when nothing was changed yet. */
  let savedText = "";
  /** How often something else was opened in the editor. */
  let timesOpened = 0;
  const saveButton = $<HTMLButtonElement>("save-local");
  const hasChanges = () => source.value !== savedText;
  /** Puts a dot on the button to save while there are changes. */
  function showChanges() {
    saveButton.classList.toggle("changed", hasChanges());
    saveButton.title = hasChanges() ? "There are changes to save (Ctrl+S)" : "Ctrl+S";
  }
  // Signing in leaves the page too, and brings back the text.
  window.addEventListener("beforeunload", (event) => {
    if (hasChanges() && !isSigningIn()) event.preventDefault();
  });
  const unsavedDialog = $<HTMLDialogElement>("unsaved-dialog");
  /** Asks whether the text may go, if it has changes that are not saved. */
  function mayReplace(): Promise<boolean> {
    if (!hasChanges()) return Promise.resolve(true);
    if (unsavedDialog.open) return Promise.resolve(false);
    $("unsaved-text").textContent =
      `Opening another schematic replaces "${doc.title || "Untitled"}", with what you changed in it.`;
    unsavedDialog.returnValue = "";
    unsavedDialog.showModal();
    return new Promise((resolve) => {
      unsavedDialog.addEventListener(
        "close",
        () => resolve(unsavedDialog.returnValue === "discard"),
        { once: true },
      );
    });
  }

  const navigation = createNavigation<Entry>(
    () => ({
      entry: picker.shown(),
      start: source.selectionStart,
      end: source.selectionEnd,
    }),
    async ({ entry, start, end }) => {
      if (entry && entry.key !== picker.shown()?.key) {
        if (!(await mayReplace())) return false;
        picker.show(findEntry(entry.path) ?? entry);
      }
      if (route === "viewer") layout.showSource();
      source.focus({ preventScroll: true });
      editor.select([{ anchor: start, head: end }]);
      syncCaretHighlight();
      return true;
    },
  );
  source.addEventListener("keydown", (event) => {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const by = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : undefined;
    // Without a place to go to, these are for the browser.
    if (!by || !navigation.canGo(by)) return;
    event.preventDefault();
    void navigation.step(by);
  });
  attachLinks(editor, {
    hintAt,
    open({ path, start, end }) {
      const entry = path === undefined ? picker.shown() : findImported(path);
      void navigation.go({ entry, start, end });
    },
    tooltip,
  });

  /** What a note says there is in a block. */
  function contentsHtml({ inventory, passengers }: Note, holder?: Cell) {
    if (inventory) return inventoryHtml(inventory, itemIcon, holder?.id === "crafter");
    const boat = holder && boatOf(holder);
    return passengers && boat ? passengersHtml(passengers, boat, { head: headIcon, icon }) : "";
  }

  function showNotes(block: PlacedBlock, at: { clientX: number; clientY: number }) {
    const html = block.cell.notes
      .map((n) => {
        const note = scene.notes.get(n) ?? { text: "(not described)" };
        const { text } = note;
        const words = text
          ? `<div class="text"><b style="color:${noteColour(shownNumber(n))}">${shownNumber(n)}</b> ${escape(text)}</div>`
          : "";
        return words + contentsHtml(note, block.cell);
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
  /** Set while the text on show has not been composed yet. */
  let waiting: number | undefined;
  /** How long it took to compose and show it the last time. */
  let effort = 0;

  function syncCaretHighlight() {
    if (document.activeElement === source) caretSelects = true;
    // The blocks do not belong to the text yet.
    if (waiting) return;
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
    *render({ size, view, blocks }, width, height) {
      return (yield* iconViewer.snapshotSteps(size, view, blocks, width, height)).toDataURL();
    },
    ensureFrame: (id, item) => {
      resources.addFrame(id, item);
    },
  });
  const browser = createBrowser(
    previews,
    async (entry) => {
      // Opening it again would only throw away any edits.
      const isOther = entry.key !== picker.shown()?.key;
      if (isOther && !(await mayReplace())) return;
      goTo(schematicAddress(linkPath(entry)));
      applyRoute("viewer");
      if (isOther) picker.show(entry);
    },
    () => picker.shown(),
  );

  const composer = createComposer({
    getSource: () => source.value,
    applySource: (nextSource, keepSelectionIndices) => {
      changeSource(nextSource, keepSelectionIndices);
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
    if (layerMode === "above") return y >= layer;
    return layerMode === "below" ? y <= layer : y === layer;
  };

  const partsPanel = $("parts");
  const partsButton = $<HTMLButtonElement>("parts-button");
  const parts = createParts({
    tree: $("parts-tree"),
    showAll: $<HTMLButtonElement>("parts-show-all"),
    hideAll: $<HTMLButtonElement>("parts-hide-all"),
    onChange: () => showChosen(),
    onPoint: (path) => {
      const inPart = ({ part, pos }: { part?: string; pos: Vec }) =>
        path !== undefined && isWithin(part, path) && inLayers(pos);
      let list: OutlineBlock[] = allBlocks.filter(inPart);
      if (!list.length) {
        // Of air, the places that it clears.
        const covered = [...scene.covered.values()].flat().filter(inPart);
        if (covered.every(({ cell }) => cell.id === "air"))
          list = covered.map(({ pos }) => ({ pos, id: "glass", properties: {} }));
      }
      viewer.highlightComponent(list.length ? `part:${path}` : "", list);
    },
    onOpen: ({ start, end }) => void navigation.go({ entry: picker.shown(), start, end }),
  });
  // On a phone it would cover most of the build.
  let partsOpen =
    localStorage.getItem("parts-open") === "1" && !window.matchMedia("(max-width: 480px)").matches;
  function openParts(open: boolean) {
    partsOpen = open;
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
    shownFor = route;
    const top = scene.size[1] - 1;
    layer = Math.max(0, Math.min(layer, top));

    $("layers-bar").hidden = top < 1;
    layerSelect.value = layerMode;
    $("layer-stepper").hidden = layerMode === "all";
    layerInput.max = String(top);
    layerInput.value = String(layer);
    $<HTMLButtonElement>("layer-down").disabled = layer === 0;
    $<HTMLButtonElement>("layer-up").disabled = layer === top;
    const [from, to] = [layerMode === "above" ? layer : 0, layerMode === "below" ? layer : top];
    $("layer-text").textContent =
      layerMode === "all"
        ? ""
        : layerMode === "single" || from === to
          ? `of 0–${top}`
          : `Shows ${from}–${to} of 0–${top}`;

    tooltip.hide();
    const uncovered = route === "viewer" && scene.covered.size > 0 && parts.anyHidden;
    sceneCells = uncovered ? uncover(scene, parts.shows) : scene.cells;
    allBlocks = uncovered ? resolveBlocks(sceneCells, scene.size).blocks : builtBlocks;
    blocks = allBlocks.filter(onShow);
    viewer.setBlocks(scene.size, currentView, blocks);
    showMarks();
    renderMaterials();
    updateSelectedOutline();
    syncCaretHighlight();
  }

  function renderMaterials() {
    const cells = sceneCells.filter(onShow).map(({ cell }) => cell);
    const materials = listMaterials(cells, scene.legend);
    if (!materials.some(({ id }) => id === selectedMaterial)) selectedMaterial = undefined;
    const total = materials.reduce((sum, { count }) => sum + count, 0);
    $("materials-total").textContent =
      `${total.toLocaleString()} ${parts.anyHidden ? "on show" : layerMode === "all" ? "in total" : layerMode === "single" ? "in this layer" : "in these layers"}`;
    $("materials").innerHTML = materials
      .map(({ id, name, symbols, count }) => {
        const stacks = count > 64 ? `, ${Math.floor(count / 64)} × 64 + ${count % 64}` : "";
        return `<button type="button" class="entry${count ? "" : " unused"}" data-material="${escape(id)}" aria-pressed="${id === selectedMaterial}" title="${escape(id)}${stacks}"><img alt="" ${iconCache.has(id) ? `src="${icon(id)}"` : `data-icon="${escape(id)}"`}><code>${escape(symbols.join(" "))}</code><span>${escape(name)}</span><b>${count.toLocaleString()}</b></button>`;
      })
      .join("");
    drawPicturesLater($("materials"), picture);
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
  createTabs<"notes" | "materials">($("details-tabs"), undefined, (tab) => {
    const isMaterials = tab === "materials";
    $("notes").hidden = isMaterials;
    for (const id of ["materials", "materials-total"]) $(id).hidden = !isMaterials;
    drawPicturesLater($("materials"), picture);
    if (isMaterials || !selectedMaterial) return;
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
    if (Number.isInteger(next) && next >= 0 && next < scene.size[1]) goToLayer(next);
  });
  layerInput.addEventListener("change", () =>
    goToLayer(
      Number.isNaN(layerInput.valueAsNumber) ? layer : Math.round(layerInput.valueAsNumber),
    ),
  );

  /** Starts a newly opened schematic with everything on show. */
  function clearViewOptions() {
    layerMode = "all";
    layer = 0;
    parts.clear();
    selectedMaterial = undefined;
  }

  function composeAndRender(rebuildParamControls: boolean, keepSelectionIndices?: number[]) {
    scene = composeDocument(doc, {
      paramOverrides,
      resolveSchematic,
      isBlock,
      isItem,
      statesOf: blockstateProperties,
    });

    const covered = [...scene.covered.values()].flat();
    for (const placed of [...scene.cells, ...covered]) {
      const frame = frameOf(placed.cell);
      if (frame && !resources.addFrame(frame.id, frame.item)) {
        scene.warnings.push({
          message: `${frame.item} has no texture, so its frame is drawn empty.`,
        });
      }
    }

    currentView = inferView(doc, scene.size);
    const resolved = resolveBlocks(scene.cells, scene.size);
    builtBlocks = allBlocks = resolved.blocks;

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
    $("parts-note").hidden = Boolean(doc.build) || !scene.cells.length;
    parts.sync(scene);
    openParts(partsOpen);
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
      goTo(addressOf({ view: "browse" }));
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
      replaceSource(reorderDocumentSections(source.value));
    });
    // What a note is on. An inventory looks different on a crafter, whatever else has the same note.
    const holders = new Map<number, Cell>();
    for (const { cell } of scene.cells)
      for (const note of cell.notes)
        if (!holders.has(note) || cell.id === "crafter" || boatOf(cell)) holders.set(note, cell);
    const rows = new Map<number, number[]>();
    for (const number of scene.notes.keys()) {
      const shown = shownNumber(number);
      rows.set(shown, [...(rows.get(shown) ?? []), number]);
    }
    $("notes").innerHTML = [...rows]
      .sort((a, b) => a[0] - b[0])
      .map(([n, same]) => {
        const slots = same.map((number) => {
          const contents = contentsHtml(scene.notes.get(number)!, holders.get(number));
          return contents && `<div data-note="${number}">${contents}</div>`;
        });
        const all = same.join(" ");
        return `<b data-note="${all}" style="background:${noteColour(n)}">${n}</b><div data-note="${all}"><div class="inventories">${slots.join("")}</div>${escape(scene.notes.get(n)!.text)}</div>`;
      })
      .join("");
    if (!scene.notes.size) $("notes").append(element("p", "There are no notes.", "muted"));
  }

  function update(resetParams = false, keepSelectionIndices?: number[]) {
    clearTimeout(waiting);
    waiting = undefined;
    const started = performance.now();
    tooltip.hide();
    if (resetParams) paramOverrides = {};
    // Text that was replaced rather than typed leaves the caret at its end.
    if (document.activeElement !== source) caretSelects = false;
    doc = parseDocument(source.value, { isBlock });
    const validNames = new Set(doc.params.map((p) => p.name));
    for (const key of Object.keys(paramOverrides)) {
      if (!validNames.has(key)) delete paramOverrides[key];
    }
    showChanges();
    composeAndRender(true, keepSelectionIndices);
    effort = performance.now() - started;
  }

  /** Puts another version of the text in the editor, which can be undone. */
  function replaceSource(next: string) {
    editor.edit(replaceText(source.value, next, editor.selections().slice(-1)));
  }

  /** The same from outside the text, for the Composer, which keeps the focus and what is selected. */
  function changeSource(next: string, keepSelectionIndices?: number[]) {
    const focused = document.activeElement as HTMLElement | null;
    if (next !== source.value) replaceSource(next);
    if (focused !== source) {
      source.blur();
      focused?.focus({ preventScroll: true });
    }
    update(false, keepSelectionIndices);
  }

  /** Follows what is typed: at once if that is quick enough, and otherwise the colours at once and the rest later. */
  function updateWhileTyping() {
    if (effort < SLOW) return update();
    showChanges();
    clearTimeout(waiting);
    waiting = window.setTimeout(update, PAUSE);
    doc = parseDocument(source.value, { isBlock });
    editor.setTokens(tokenizeSchematic(source.value, { doc, isBlock }), []);
  }

  /** Problems show under the source, or with the scene in the Composer or if the source is hidden. */
  function placeMessages() {
    if (route === "viewer" && layout.sourceShown) $("viewer-source-slot").append($("messages"));
    else $("info").after($("messages"));
  }

  function nameTab() {
    // The help names itself, after its topic.
    if (route === "help") return;
    const page = route === "browse" ? "Browse" : doc?.title || "Untitled";
    document.title = `${page} · Redstone TextSchematics`;
  }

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
    if (route === "browse" || route === "help") return layout.restore();
    const slot = route === "compose" ? $("compose-source-slot") : $("viewer-source-slot");
    if (editor.element.parentElement !== slot) slot.append(editor.element);
    placeMessages();
    editor.refresh();
    viewer.highlight(null);
    // What the mouse does here is not the same on both pages.
    describeCamera();
    // The Composer always shows every layer and part.
    if (doc && scene && route !== shownFor) {
      showChosen();
      composer.sync(doc, scene, selectedInstanceIds);
    }
    viewer.draw();
  }

  // The address bar links to the schematic on show, and so does the Viewer in the top bar, which
  // keeps the link while the Composer is open.
  function setLink(address: string) {
    $<HTMLAnchorElement>("nav-viewer").setAttribute("href", address);
    // Replaced, not pushed: going Back should not reload a schematic over your edits.
    if (route === "viewer") history.replaceState(null, "", address);
  }
  const unknownLink = (path: string) => status.fail(`There is no schematic at "${path}".`);

  const exportZipBtn = $<HTMLButtonElement>("export-zip");
  function refreshExportButton() {
    const count = Object.keys(savedTexts()).length;
    exportZipBtn.textContent = count > 0 ? `Export zip (${count})` : "Export zip";
    exportZipBtn.disabled = count === 0;
  }
  refreshExportButton();
  onCatalogChange(refreshExportButton);
  exportZipBtn.addEventListener("click", () => exportZip(savedTexts()));

  const accountDialog = createAccountDialog(() => ({
    text: source.value,
    path: picker.shown()?.path,
  }));

  /** Does something with the library, and says how that went: `done`, or what the work returns. */
  async function manage(work: () => unknown, done?: string) {
    status.busy();
    try {
      const result = await work();
      status.say(done ?? String(result));
    } catch (error) {
      status.fail(error);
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
        () => navigator.clipboard.writeText(location.origin + schematicAddress(linkPath(entry))),
        "The link is copied.",
      ),
    );

    const saveCopy = button("Save a copy", () => askWhereToSave(`${path}-2`));

    if (origin === "shipped") return savesInPlace(entry) ? [copyLink, saveCopy] : [copyLink];
    if (origin === "community") {
      const copy = inLibrary(path);
      const add = (text: string, done: string) =>
        button(
          text,
          () =>
            manage(async () => {
              if (!account()) return addToLocalLibrary(entry);
              await addOnline(path);
              // An older copy in this browser would go before it.
              removeFromLocalLibrary(path);
            }, done),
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
      saveCopy,
      confirmButton("Delete", "Really delete?", () =>
        manage(remove, "Deleted. The text is still here, until you open another schematic."),
      ),
    ];
  }

  $("new-build").addEventListener("click", async () => {
    if (!(await mayReplace())) return;
    source.value = NEW_BUILD_TEMPLATE;
    savedText = source.value;
    timesOpened++;
    // The text that these were in cannot be opened again.
    navigation.forget(({ entry }) => entry === undefined);
    clearViewOptions();
    selectedInstanceIds.clear();
    picker.move();
    update(true, [0]);
    if (route !== "compose") {
      goTo(addressOf({ view: "compose" }));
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

  /** Whether you made it. */
  const isMine = ({ origin, path }: Entry) =>
    !path.startsWith("@") && (origin === "online" || origin === "browser");
  /** Whether saving changes the schematic itself, rather than to ask for a place. */
  const savesInPlace = (entry: Entry) =>
    isMine(entry) || (import.meta.env.DEV && entry.origin === "shipped");

  function askWhereToSave(path = inferSavePath(source.value)) {
    if (account() && isShipped(path)) path += "-2";
    savePathInput.value = path;
    $("save-places").hidden = !account();
    $("save-hint").hidden = account() !== undefined || !isOnline;
    $<HTMLInputElement>("save-online").checked = true;
    checkSave();
    saveDialog.showModal();
    savePathInput.select();
  }
  saveButton.addEventListener("click", saveShown);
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
    const before = timesOpened;
    if (online) {
      await saveOnline(path, text);
      // It would hide the one online.
      removeFromLocalLibrary(path);
    } else saveToLocalLibrary(path, text);
    // Something else can be open by now, as the server takes a while.
    if (timesOpened !== before) return `Saved "${path}".`;
    picker.move(findEntry(path));
    return online
      ? `Saved "${path}" online. The link in the address bar works for everyone.`
      : `Saved "${path}" in this browser.`;
  }

  /** Saves to where the schematic came from, and asks where to if you cannot change it there. */
  function saveShown() {
    const text = source.value;
    const shown = picker.shown();
    if (!shown || !savesInPlace(shown)) return askWhereToSave();
    const { path, origin } = shown;
    if (isMine(shown)) return void manage(() => save(path, text, origin === "online"));
    void manage(() => saveToFile(path, text), `Saved to schematics/${path}.txt.`);
  }
  window.addEventListener("keydown", (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
    if (event.key.toLowerCase() !== "s") return;
    // Also without anything to save, as the browser would save the page.
    event.preventDefault();
    if (event.repeat || route === "browse" || route === "help") return;
    if (document.querySelector("dialog[open]")) return;
    saveShown();
  });

  saveForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const path = normalizeLibPath(savePathInput.value);
    if (!path || pathProblem(path)) return checkSave();
    saveConfirm.disabled = true;
    try {
      status.say(await save(path, source.value, savesOnline()));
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
  /** Whether the last press was a click with a mouse or pen, and not a drag. */
  let clicked = false;

  canvas.addEventListener("pointerdown", (event) => {
    tooltip.hide();
    // Focus the 3D canvas so keyboard shortcuts (Arrows, PgUp/PgDn, Delete) work immediately.
    canvas.focus({ preventScroll: true });
    // Else the outline that shows where Tab went stays until the focus has been elsewhere.
    canvas.classList.add("clicked");
    if (event.button === 0) downPos = [event.clientX, event.clientY];
    clicked = false;
  });

  canvas.addEventListener("blur", () => canvas.classList.remove("clicked"));

  canvas.addEventListener("pointerup", (event) => {
    if (viewer.flying) return void (downPos = null);
    if (!downPos || event.button !== 0) {
      downPos = null;
      return;
    }
    const dist = Math.hypot(event.clientX - downPos[0], event.clientY - downPos[1]);
    downPos = null;
    if (dist >= 5) return;
    clicked = event.pointerType !== "touch";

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

  // Not in the Composer, where clicks select what to move, and not by touch, as flying takes a keyboard.
  canvas.addEventListener("dblclick", () => {
    if (route !== "viewer" || !clicked) return;
    // Its clicks were not meant to select a block.
    clearCaretHighlight();
    flight.start();
    // The focus comes from the text here, which would show it as if Tab was used.
    canvas.classList.add("clicked");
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
    showHud(
      $("block-hud"),
      block ? describeBlock(block, inst ? (inst.label ?? inst.target) : undefined) : [],
    );
  }

  canvas.addEventListener("wheel", tooltip.hide, { passive: true });
  canvas.addEventListener("pointerleave", () => {
    if (viewer.flying) return;
    tooltip.hide();
    viewer.highlight(null);
    highlightNotes([]);
    showHud($("block-hud"), []);
  });

  // Undo and redo work in the Composer without going to the text first.
  window.addEventListener("keydown", (event) => {
    if (route !== "compose" || !(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key !== "z" && key !== "y") return;
    const focused = event.target as HTMLElement;
    if (focused.matches("input, textarea") || document.querySelector("dialog[open]")) return;
    event.preventDefault();
    source.focus({ preventScroll: true });
    document.execCommand(key === "y" || event.shiftKey ? "redo" : "undo");
    source.blur();
    focused.focus({ preventScroll: true });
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
      changeSource(next, []);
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
      changeSource(
        res.text,
        selectedEntries.map((e) => e.idx),
      );
    }
  });

  source.addEventListener("input", updateWhileTyping);
  // Everything outside the text works with the scene that belongs to it.
  source.addEventListener("blur", () => {
    if (waiting) update();
  });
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
    if (formatted !== source.value) replaceSource(formatted);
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
    if (route === "viewer") lines.push("Double-click to fly");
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
    onShading: (shading) => {
      viewer.setShading(shading);
      previewViewer.setShading(shading);
    },
    onLegendKeys: (show) => $("materials").classList.toggle("with-keys", show),
  });
  const pointAtNote = (event: PointerEvent) => {
    const row = (event.target as HTMLElement).closest<HTMLElement>("[data-note]");
    const notes = event.type === "pointerleave" || !row ? "" : row.dataset.note!;
    if (notes === pointedNotes.join(" ")) return;
    pointedNotes = notes ? notes.split(" ").map(Number) : [];
    highlightNotes(pointedNotes);
    showMarks();
  };
  $("notes").addEventListener("pointerover", pointAtNote);
  $("notes").addEventListener("pointerleave", pointAtNote);
  vtToggle.addEventListener("change", async () => {
    const useVt = vtToggle.checked;
    vtToggle.disabled = true;
    $("stage-loader").hidden = false;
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
      status.fail(error);
    } finally {
      vtToggle.disabled = false;
      $("stage-loader").hidden = true;
    }
  });

  describeCamera();
  viewer.enableControls();
  applyRoute(route);
  const back = await finishSignIn();
  const asked = parseRoute().path;
  // Signing in may have started from a page that does not link to what was open.
  const wanted = asked ?? (back ? back.open?.path : recallOpen());
  const found = wanted === undefined ? undefined : await findShared(wanted);
  // A visit without a link keeps a clean address until a schematic is picked.
  let linking = asked !== undefined && found !== undefined;
  document.body.classList.remove("starting");
  $("stage-loader").hidden = true;
  /** The families of which the variants are loaded. */
  const withVariants = new Set<string>();
  const picker = createPicker(
    {
      onPick(entry) {
        source.value = entry.text;
        savedText = source.value;
        timesOpened++;
        rememberOpen(entry);
        navigation.forget((place) => place.entry === undefined);
        clearViewOptions();
        if (linking) setLink(schematicAddress(linkPath(entry)));
        linking = true;
        selectedInstanceIds.clear();
        update(true);
        viewer.reset();
      },
      onMove(entry) {
        // Once saved, that is the text to compare with.
        if (entry) savedText = entry.text;
        showChanges();
        rememberOpen(entry);
        setLink(schematicAddress(entry && linkPath(entry)));
      },
      mayReplace,
      loadVariants,
      editorText: () => source.value,
      actions: placeActions,
    },
    found,
  );
  // Signing in leads back to the page it started from.
  applyRoute(parseRoute().view);
  if (back) followHelp();
  if (asked === undefined && found) setLink(schematicAddress(linkPath(found)));
  // What was open is not in the library, such as a new build.
  if (back?.open && asked === undefined && !found) {
    picker.move();
    savedText = NEW_BUILD_TEMPLATE;
  }
  browser.prepare();
  if (asked !== undefined && !found) {
    setLink(schematicAddress());
    unknownLink(asked);
  }
  if (back?.open && back.open.text !== source.value) {
    source.value = back.open.text;
    update(true);
  }
  if (back?.problem) accountDialog.show(back.problem);
  else if (back && account()) status.say(`Signed in as ${account()!.user.name}.`);
  // The library from the last visit is there already, so a server that is away does no harm.
  else if (account()) refreshLibrary().catch(console.warn);

  /** Loads the variants of what someone shares once, as the server only sends them for a path. */
  async function loadVariants({ path, familyId }: Entry) {
    if (path === familyId || withVariants.has(familyId)) return;
    withVariants.add(familyId);
    await getShared(path).then(addCommunity, (error) => {
      withVariants.delete(familyId);
      console.warn(error);
    });
  }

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

  onNavigate(async () => {
    const address = currentAddress();
    const { view, path } = parseRoute();
    applyRoute(view);
    const shown = picker.shown();
    if (view !== "viewer" || (shown && path === linkPath(shown))) return;
    // Going back to an address without a link does not bring back what was shown then.
    if (path === undefined) return setLink($("nav-viewer").getAttribute("href")!);
    const entry = await findShared(path);
    if (address !== currentAddress()) return;
    if (entry) {
      const may = await mayReplace();
      // The address can change while the question is open.
      if (address !== currentAddress()) return;
      if (may) return picker.show(entry);
      const link = $("nav-viewer").getAttribute("href")!;
      return history.replaceState(null, "", link);
    }
    history.replaceState(null, "", $<HTMLAnchorElement>("nav-viewer").getAttribute("href"));
    unknownLink(path);
  });
}

setUpRoutes();
const followHelp = setUpHelp($("help"), $("help-page"));

function startApp() {
  start().catch((error: Error) => {
    console.error(error);
    for (const loader of document.querySelectorAll(".loader")) {
      loader.classList.add("failed");
      loader.textContent = `The app could not start: ${error.message}`;
    }
  });
}

if (parseRoute().view !== "help") startApp();
else {
  // A window with only the help needs nothing of the game, until someone goes on to another page.
  const stop = onNavigate(() => {
    const { view } = parseRoute();
    if (view === "help") return;
    stop();
    document.body.dataset.route = view;
    startApp();
  });
}
