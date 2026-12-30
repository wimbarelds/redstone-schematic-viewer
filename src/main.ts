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
  saveToFile,
  saveToLocalLibrary,
  type Entry,
} from "./library/catalog";
import { createBuild } from "./build/build";
import { isIn } from "./build/parts-model";
import { readSymbolUse, type SymbolUse } from "./build/symbols";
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
import { download, inferSavePath, normalizeLibPath } from "./library/local-library";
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
import { holds, listMaterials, materialName } from "./minecraft/materials";
import { resolveBlocks, type PlacedBlock, type Vec } from "./minecraft/blocks";
import { kindOf, type Cell, type Note, type View } from "./language/cell";
import { boatOf, headOf } from "./minecraft/models/mobs";
import { noteColour, notesToMark } from "./scene/note-marks";
import { createParts, isWithin, uncover } from "./panels/parts";
import { createPicker, describeDocument, findPath } from "./panels/picker";
import { createStatus } from "./panels/status";
import { createPreviews } from "./scene/previews";
import { createChangesView } from "./editor/changes-view";
import { createToolbar } from "./scene/toolbar";
import { createSchematicTabs } from "./ui/schematic-tabs";
import {
  addressOf,
  currentAddress,
  currentVisit,
  goTo,
  onNavigate,
  parseRoute,
  schematicAddress,
  setUpRoutes,
  type Mode,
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
import { setTip, showTips, tipHtml } from "./ui/tips";
import { createTooltip } from "./ui/tooltip";
import { partsOf, type Diagnostic, type DocumentNode, type Span } from "./language/ast";
import { findCaretTarget, findSpanForBlock } from "./language/caret-target";
import {
  composeDocument,
  type ComposedScene,
  type ComposeOptions,
  type ResolvedParam,
} from "./language/compose";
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
import { createWorkspace, freshView, plainBreaks, type OpenSchematic } from "./workspace";
import { newState } from "./editor/canvas-editor";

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

/** What is open when nothing else was asked for. */
const FIRST = "components/pulse-extender";

/** A schematic that takes longer than this to compose and show, in ms, follows the text after a pause in the typing. */
const SLOW = 30;
/** How long that pause is, in ms. */
const PAUSE = 250;

const MODE_KEY = "mode";
/** How long it takes before scrolling goes another part in or out, in ms. */
const STEP_PAUSE = 300;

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
  let mode: Mode = document.body.dataset.mode === "build" ? "build" : "source";
  let doc: DocumentNode;
  let scene: ComposedScene;
  let currentView: View = "side";
  /** The blocks when all parts are on show. */
  let builtBlocks: PlacedBlock[] = [];
  /** The same, but with what hidden parts were covering instead of the blocks of these parts. */
  let allBlocks: PlacedBlock[] = [];
  /** What those blocks are made from. */
  let sceneCells: ComposedScene["cells"] = [];
  /** The blocks on show: all of them, or those of the chosen layers and parts. */
  let blocks: PlacedBlock[] = [];
  let selectedMaterial: string | undefined;
  /** The blocks that Focus goes to. */
  let outlined: PlacedBlock[] = [];
  const workspace = createWorkspace();
  /** The schematic on show. There is none until one is opened, and it may be closed since. */
  let tab!: OpenSchematic;
  const isOpen = () => tab !== undefined && workspace.find(tab.id) === tab;
  const shown = () => (isOpen() ? tab.entry : undefined);
  const paramsBar = $("params-bar");
  const status = createStatus($("info"));

  const layout = createLayout(
    () => {
      placeMessages();
      editor.refresh();
    },
    () => mode === "build" && build.canEscape,
  );
  const viewer = new Viewer($<HTMLCanvasElement>("canvas"), resources, placeOverlay);
  // The toolbar.
  viewer.covered = 58;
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
    const show = toolbar.showsPins;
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
    $("overlay").innerHTML = badges.join("");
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
  showTips();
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

  const textOf = (one: OpenSchematic) => (one === tab ? source.value : one.editor.text);
  const hasChanges = (one: OpenSchematic) => textOf(one) !== one.savedText;
  const saveButton = $<HTMLButtonElement>("save-local");
  const undoButton = $<HTMLButtonElement>("undo");
  const redoButton = $<HTMLButtonElement>("redo");
  /** Puts a dot on the button to save, and on the tab, while there are changes. */
  function showChanges() {
    const isChanged = isOpen() && hasChanges(tab);
    saveButton.classList.toggle("changed", isChanged);
    setTip(saveButton, isChanged ? "There are changes to save" : "Save", { keys: "Ctrl+S" });
    const { history } = editor.state();
    undoButton.disabled = !history.canUndo;
    redoButton.disabled = !history.canRedo;
    changesButton.hidden = !isChanged;
    if (comparing) compare(isChanged);
    renderTabs();
    storeSoon();
  }

  /** Whether the changes are on show, in the place of the editor. */
  let comparing = false;
  const changesButton = $<HTMLButtonElement>("show-changes");
  const changesView = createChangesView($("source-changes"), {
    onGo: (offset) => showInText({ start: offset, end: offset }),
  });
  function compare(on: boolean) {
    if (!on && !comparing) return;
    comparing = on;
    changesButton.ariaPressed = String(on);
    $("source-slot").hidden = on;
    $("source-changes").hidden = !on;
    if (!on) return editor.refresh();
    const [before, after] = [tab.savedText, source.value];
    const optionsFor = (text: string) => ({ doc: parseDocument(text, { isBlock }), isBlock });
    changesView.render(before, after, optionsFor(before), optionsFor(after));
  }
  changesButton.addEventListener("click", () => compare(!comparing));

  for (const [button, go] of [
    [undoButton, () => editor.undo()],
    [redoButton, () => editor.redo()],
  ] as const) {
    button.addEventListener("click", () => {
      go();
      if (waiting) update();
    });
  }

  // ---- the schematics that are open, each in a tab

  const schematicTabs = createSchematicTabs({
    list: $("page-tabs"),
    browse: $("nav-browse"),
    onSelect: (id) => select(workspace.find(id)!),
    onClose: (id) => void close(id),
  });
  function renderTabs() {
    const list = workspace.tabs.map((one) => ({
      id: one.id,
      title: one.title,
      changed: hasChanges(one),
    }));
    const selected = { browse: "", viewer: isOpen() ? tab.id : undefined, help: undefined }[route];
    schematicTabs.render(list, selected);
  }

  let storing = 0;
  function store() {
    clearTimeout(storing);
    storing = 0;
    if (isOpen()) tab.editor = editor.state();
    workspace.store(isOpen() ? tab : undefined);
  }
  function storeSoon() {
    storing ||= window.setTimeout(store, 500);
  }
  window.addEventListener("pagehide", store);
  // A reload brings back what is open, but closing the window does not. Signing in leaves the page too.
  window.addEventListener("beforeunload", (event) => {
    if (workspace.tabs.some(hasChanges) && !isSigningIn()) event.preventDefault();
  });

  const unsavedDialog = $<HTMLDialogElement>("unsaved-dialog");
  /** Asks whether a text may go, if it has changes that are not saved. */
  function mayDiscard(one: OpenSchematic): Promise<boolean> {
    if (!hasChanges(one)) return Promise.resolve(true);
    if (unsavedDialog.open) return Promise.resolve(false);
    $("unsaved-text").textContent = `What you changed in "${one.title}" will be gone.`;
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

  const addressOfTab = ({ entry, path }: OpenSchematic) =>
    schematicAddress(entry ? linkPath(entry) : path);
  /** The address bar links to the schematic on show. */
  function setLink() {
    if (route === "viewer" && isOpen())
      history.replaceState({ tab: tab.id }, "", addressOfTab(tab));
  }
  /** The tab with a schematic of the library, which opens if it is not there yet. */
  const tabFor = (entry: Entry) =>
    workspace.of(entry) ?? workspace.add(entry.text, entry.name, entry);

  /** Puts one of the schematics that are open on show, the way it was left. */
  function show(next: OpenSchematic) {
    clearTimeout(waiting);
    waiting = undefined;
    flight.stop();
    if (tab !== next && isOpen()) {
      tab.editor = editor.state();
      tab.camera = viewer.camera;
    }
    tab = next;
    compare(false);
    selectedMaterial = undefined;
    caretSelects = false;
    parts.use(tab.parts);
    editor.open(tab.editor);
    picker.show(tab.entry);
    const { camera } = tab;
    update();
    if (camera) viewer.camera = camera;
    else viewer.setSide(null);
    describeCamera();
    renderTools();
  }

  /** Goes to one of the schematics that are open. */
  function select(next: OpenSchematic) {
    goTo(addressOfTab(next), { tab: next.id });
    applyRoute("viewer");
    if (next !== tab) show(next);
    renderTabs();
  }

  /** Follows what leads from one schematic to another, and says so, as it could go unnoticed. */
  function follow(entry: Entry) {
    const next = tabFor(entry);
    if (next === tab) return;
    select(next);
    status.say(`Opened schematic: ${next.title}`);
  }

  async function close(id: string) {
    const one = workspace.find(id);
    if (!one || !(await mayDiscard(one)) || workspace.find(id) !== one) return;
    // The text cannot be opened again if it is not in the library.
    navigation.forget((place) => place.tab === id && !place.entry);
    const next = workspace.remove(one);
    storeSoon();
    if (one !== tab || route !== "viewer") return renderTabs();
    if (next) return select(next);
    goTo(addressOf({ view: "browse" }));
    applyRoute("browse");
  }

  const navigation = createNavigation<Entry>(
    () => ({
      tab: tab.id,
      entry: tab.entry,
      start: source.selectionStart,
      end: source.selectionEnd,
    }),
    async ({ tab: id, entry, start, end }) => {
      const next = workspace.find(id) ?? (entry && tabFor(findEntry(entry.path) ?? entry));
      if (!next) return false;
      if (next !== tab) {
        select(next);
        status.say(`Opened schematic: ${next.title}`);
      }
      showInText({ start, end });
      return true;
    },
  );
  /** Selects a place in the text, which it goes to if that is not on show. */
  function showInText({ start, end }: Pick<Span, "start" | "end">) {
    compare(false);
    setMode("source");
    layout.showSide();
    source.focus({ preventScroll: true });
    editor.select([{ anchor: start, head: end }]);
    syncCaretHighlight();
  }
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
      const place =
        path === undefined ? { tab: tab.id, entry: tab.entry } : { entry: findImported(path) };
      void navigation.go({ ...place, start, end });
    },
    tooltip,
  });

  /** What a note says there is in a block. */
  function contentsHtml({ inventory, passengers }: Note, holder?: Cell) {
    if (inventory) return inventoryHtml(inventory, itemIcon, holder?.id === "crafter");
    const boat = holder && boatOf(holder);
    return passengers && boat ? passengersHtml(passengers, boat, { head: headIcon, icon }) : "";
  }

  /** What the notes of a block say, and what is in it. */
  const notesHtml = (block: PlacedBlock) =>
    block.cell.notes
      .map((n) => {
        const note = scene.notes.get(n) ?? { text: "(not described)" };
        const { text } = note;
        const words = text
          ? `<div class="text"><b style="color:${noteColour(shownNumber(n))}">${shownNumber(n)}</b> ${escape(text)}</div>`
          : "";
        return words + contentsHtml(note, block.cell);
      })
      .join("");

  function showNotes(block: PlacedBlock, at: { clientX: number; clientY: number }) {
    const html = notesHtml(block);
    if (!html) return tooltip.hide();
    // The block can be all around the camera here, so stay clear of the crosshair instead.
    if (viewer.flying) {
      const [left, top] = [at.clientX - 16, at.clientY - 16];
      const crosshair = { left, top, right: left + 32, bottom: top + 32 };
      return tooltip.show(html, crosshair, at.clientX, at.clientY);
    }
    const { left, top } = canvas.getBoundingClientRect();
    const box = viewer.outlineOf(block);
    const outline = {
      left: left + box.left,
      right: left + box.right,
      top: top + box.top,
      bottom: top + box.bottom,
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
          tab.params[p.name] = matched ?? select.value;
          composeAndRender(false);
        });
        label.append(select);
      } else if (typeof p.defaultValue === "boolean") {
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.dataset.param = p.name;
        checkbox.checked = Boolean(p.value);
        checkbox.addEventListener("change", () => {
          tab.params[p.name] = checkbox.checked;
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
          tab.params[p.name] = clamped;
          composeAndRender(false);
        });
        label.append(input);
      } else {
        const input = document.createElement("input");
        input.type = "text";
        input.dataset.param = p.name;
        input.value = scalarText(p.value);
        input.addEventListener("input", () => {
          tab.params[p.name] = input.value;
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
    if (!caretSelects || !doc || !scene || mode !== "source") return clearCaret();
    const target = findCaretTarget(doc, source.selectionStart, allBlocks, scene.instances);
    if (target) {
      editor.setActiveSpan(target.span);
      const shown = target.blocks.filter(onShow);
      viewer.highlightCaret(shown.length ? target.key : "", shown);
      caretBlocks = shown;
    } else clearCaret();
  }

  let caretBlocks: PlacedBlock[] = [];
  function clearCaret() {
    caretBlocks = [];
    editor.setActiveSpan(null);
    viewer.highlightCaret("", []);
  }
  function clearCaretHighlight() {
    caretSelects = false;
    clearCaret();
  }

  source.addEventListener("focus", syncCaretHighlight);
  source.addEventListener("click", syncCaretHighlight);
  source.addEventListener("keyup", syncCaretHighlight);
  document.addEventListener("selectionchange", () => {
    if (document.activeElement === source) syncCaretHighlight();
  });

  /** Outlines the material that was chosen from the list, or what is selected in Build. */
  function updateSelectedOutline() {
    const id = selectedMaterial;
    const places = new Set(
      mode === "build" && !id ? build.selectedBlocks().map(({ pos }) => pos.join()) : [],
    );
    outlined = id
      ? blocks.filter(({ cell }) => holds(cell, id))
      : places.size
        ? blocks.filter(({ pos }) => places.has(pos.join()))
        : [];
    const key = id ? `material:${id}` : [...places].join(" ");
    viewer.selectComponent(outlined.length ? key : "", outlined);
  }

  const previews = createPreviews({
    *render({ size, view, blocks }, width, height) {
      return (yield* iconViewer.snapshotSteps(size, view, blocks, width, height)).toDataURL();
    },
    ensureFrame: (id, item) => {
      resources.addFrame(id, item);
    },
  });
  const browser = createBrowser(previews, (entry) => select(tabFor(entry)), shown);

  let symbolUse: SymbolUse | undefined;
  onCatalogChange(() => void (symbolUse = undefined));
  const build = createBuild({
    resources,
    text: () => source.value,
    doc: () => doc,
    scene: () => scene,
    blocks: () => builtBlocks,
    onShow: () => blocks,
    state: () => tab.build,
    isActive: () => mode === "build" && isOpen(),
    compose: composeOptions,
    parse: (text) => parseDocument(text, { isBlock }),
    apply: changeSource,
    parts: {
      sightOf: (path) => parts.sightOf(path),
      toggle: (path, alone) => parts.toggle(path, alone),
      lockOf: (path) => parts.lockOf(path),
      lock: (path, locked) => parts.lock(path, locked),
      asWritten: (path, locked) => parts.asWritten(path, locked),
    },
    resolve: resolveSchematic,
    onEdit: () => layout.showSide(),
    onView(goes) {
      // Layers are counted from the bottom of what is on show.
      if (goes) Object.assign(tab, { layerMode: "all", layer: 0 });
      showChosen(goes);
      describeCamera();
    },
    onSelect() {
      if (selectedMaterial) {
        selectedMaterial = undefined;
        renderMaterials();
      }
      updateSelectedOutline();
      renderTools();
    },
    onPoint(list, key) {
      const places = new Set(list.map(({ pos }) => pos.join()));
      const pointed = places.size ? blocks.filter(({ pos }) => places.has(pos.join())) : [];
      viewer.highlightComponent(pointed.length ? key : "", pointed);
    },
    openSchematic(path) {
      const entry = findImported(path);
      if (entry) follow(entry);
      else status.fail(`There is no schematic at "${path}".`);
    },
    showInText,
    symbolUse: () =>
      (symbolUse ??= readSymbolUse(
        entries.map(({ text }) => text),
        isBlock,
      )),
    allBlocks: allBlockIds,
    itemOf: itemOfBlock,
    icon: (id) => icon(id),
    itemIcon: (id, potion) => itemIcon(id, potion),
    titleOf: materialName,
    notesHtml,
    contentsHtml: (note) => contentsHtml(note),
    tooltip,
    say: (text) => status.say(text),
    previews,
    setPreviewScene(preview) {
      if (!preview) return;
      previewViewer.setBlocks(preview.size, preview.view, preview.blocks);
      previewViewer.resetFramed();
    },
    resetPreviewCamera: () => previewViewer.resetFramed(),
  });

  /** The lowest height on show, from which layers are counted, and how many there are. */
  let floor = 0;
  let layers = 1;
  const inLayers = ([, y]: Vec) => {
    const at = y - floor;
    if (tab.layerMode === "all") return true;
    if (tab.layerMode === "above") return at >= tab.layer;
    return tab.layerMode === "below" ? at <= tab.layer : at === tab.layer;
  };

  const partsPanel = $("parts");
  const partsButton = $<HTMLButtonElement>("parts-button");
  const parts = createParts({
    tree: $("parts-tree"),
    showAll: $<HTMLButtonElement>("parts-show-all"),
    hideAll: $<HTMLButtonElement>("parts-hide-all"),
    onChange() {
      showChosen();
      build.render();
    },
    onLock() {
      choosePointable();
      build.render();
    },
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
    onOpen: ({ start, end }) => void navigation.go({ tab: tab.id, entry: tab.entry, start, end }),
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

  /** Whether a block is on show: one of the chosen layers, of a part that is not hidden and that you are in. */
  let onShow: (block: { pos: Vec; part?: string; copies?: readonly number[] }) => boolean = () =>
    true;

  const toolbar = createToolbar({
    onFocus() {
      const list = caretBlocks.length ? caretBlocks : outlined;
      viewer.goTo(viewer.boxAround(list));
    },
    onEnter: () => build.enterSelected(),
    onReset: () => viewer.reset(),
    onSide(side) {
      viewer.setSide(side);
      describeCamera();
    },
    onFly: () => flight.toggle(),
    onPins: showMarks,
    onLayers(layerMode, layer) {
      Object.assign(tab, { layerMode, layer });
      showChosen();
    },
    onExplode(amount) {
      tab.explode = amount;
      tooltip.hide();
      viewer.setApart(amount / 100);
      renderTools();
    },
  });
  function renderTools() {
    if (!tab) return;
    const { layerMode, layer, explode } = tab;
    toolbar.render({
      side: viewer.side,
      flying: viewer.flying,
      canEnter: build.canEnter,
      layerMode,
      layer,
      layers,
      explode,
      comesApart: viewer.comesApart,
    });
  }

  /** Puts the blocks of the chosen layers and parts on show, and lists what they take to build. */
  function showChosen(goes = false) {
    const inside = build.level;
    const shows = (part?: string) => parts.shows(part) && (!inside || isWithin(part, inside.path));
    // What another part covers is there as soon as you do not see that one.
    const uncovered = scene.covered.size > 0 && (parts.anyHidden || inside !== undefined);
    sceneCells = uncovered ? uncover(scene, shows) : scene.cells;
    allBlocks = uncovered ? resolveBlocks(sceneCells, scene.size).blocks : builtBlocks;
    const within = inside && allBlocks.filter((block) => isIn(block, inside));
    const bounds = within && viewer.boxAround(within, false);
    [floor, layers] = bounds ? [bounds[0][1], bounds[1][1] - bounds[0][1]] : [0, scene.size[1]];
    tab.layer = Math.max(0, Math.min(tab.layer, layers - 1));
    onShow = (block) =>
      inLayers(block.pos) && shows(block.part) && (!inside || isIn(block, inside));

    tooltip.hide();
    blocks = allBlocks.filter(onShow);
    choosePointable();
    viewer.setBlocks(scene.size, currentView, blocks, {
      bounds,
      groupOf: build.groupOf(within ?? allBlocks),
      all: within ?? allBlocks,
      goThere: goes,
    });
    viewer.setApart(tab.build.slice && mode === "build" ? 0 : tab.explode / 100);
    renderTools();
    showMarks();
    renderMaterials();
    updateSelectedOutline();
    syncCaretHighlight();
  }

  /** The blocks on show that are not locked. */
  let pointable: PlacedBlock[] = [];
  function choosePointable() {
    // Inside a part that is locked, that part is what you are there for.
    const isInLocked = parts.lockOf(build.level?.path ?? "") === "locked";
    pointable = isInLocked ? blocks : blocks.filter((block) => !parts.isLocked(block));
  }

  function renderMaterials() {
    const cells = sceneCells.filter(onShow).map(({ cell }) => cell);
    const materials = listMaterials(cells, scene.legend);
    if (!materials.some(({ id }) => id === selectedMaterial)) selectedMaterial = undefined;
    const total = materials.reduce((sum, { count }) => sum + count, 0);
    $("materials-total").textContent =
      `${total.toLocaleString()} ${parts.anyHidden || build.level ? "on show" : tab.layerMode === "all" && !build.level ? "in total" : tab.layerMode === "single" ? "in this layer" : "in these layers"}`;
    $("materials").innerHTML = materials
      .map(({ id, name, symbols, count }) => {
        const stacks = count > 64 ? `${Math.floor(count / 64)} × 64 + ${count % 64}` : undefined;
        return `<button type="button" class="entry${count ? "" : " unused"}" data-material="${escape(id)}" aria-pressed="${id === selectedMaterial}" ${tipHtml(id, { more: stacks })}><img alt="" ${iconCache.has(id) ? `src="${icon(id)}"` : `data-icon="${escape(id)}"`}><code>${escape(symbols.join(" "))}</code><span>${escape(name)}</span><b>${count.toLocaleString()}</b></button>`;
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
  type DetailsTab = "inside" | "notes" | "materials";
  /** What is below the scene, in Source and in Build. */
  const detailsTab: Record<Mode, DetailsTab> = { source: "notes", build: "inside" };
  const markDetails = createTabs<DetailsTab>($("details-tabs"), undefined, showDetails);
  function showDetails(name: DetailsTab) {
    detailsTab[mode] = name;
    for (const id of ["ribbon", "ribbon-title"]) $(id).hidden = name !== "inside";
    $("notes").hidden = name !== "notes";
    for (const id of ["materials", "materials-total"]) $(id).hidden = name !== "materials";
    drawPicturesLater($("materials"), picture);
    if (name === "inside") build.renderRibbon();
    if (name === "materials" || !selectedMaterial) return;
    // An outline would be hard to get rid of with its material out of sight.
    selectedMaterial = undefined;
    renderMaterials();
    updateSelectedOutline();
  }

  const modeButtons = [...$("mode-switch").querySelectorAll<HTMLButtonElement>("[data-mode]")];
  /** Switches between working on the text and building with the parts. */
  function setMode(next: Mode, { remember = true } = {}) {
    if (remember) localStorage.setItem(MODE_KEY, next);
    if (next === mode) return;
    if (waiting) update();
    mode = next;
    selectedMaterial = undefined;
    showMode();
    if (!doc || !isOpen()) return;
    clearCaretHighlight();
    build.render();
    // Inside a part, there is less on show than in the text.
    showChosen(tab.build.inside !== "");
  }
  function showMode() {
    document.body.dataset.mode = mode;
    for (const button of modeButtons) button.ariaPressed = String(button.dataset.mode === mode);
    markDetails(detailsTab[mode]);
    showDetails(detailsTab[mode]);
    placeMessages();
    editor.refresh();
    describeCamera();
  }
  for (const button of modeButtons)
    button.addEventListener("click", () => setMode(button.dataset.mode as Mode));

  function composeOptions(): ComposeOptions {
    return {
      paramOverrides: tab.params,
      resolveSchematic,
      isBlock,
      isItem,
      statesOf: blockstateProperties,
    };
  }

  function composeAndRender(rebuildParamControls: boolean) {
    scene = composeDocument(doc, composeOptions());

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

    $("parts-note").hidden = Boolean(doc.build) || !scene.cells.length;
    parts.sync(scene);
    openParts(partsOpen);
    build.sync();
    showChosen();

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
            ? `<button type="button" class="${severity}" data-offset="${span.start}" ${tipHtml("Go to this line")}>${escape(message)}</button>`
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
  function update() {
    clearTimeout(waiting);
    waiting = undefined;
    const started = performance.now();
    tooltip.hide();
    // Text that was replaced rather than typed leaves the caret at its end.
    if (document.activeElement !== source) caretSelects = false;
    doc = parseDocument(source.value, { isBlock });
    const validNames = new Set(doc.params.map((p) => p.name));
    for (const key of Object.keys(tab.params)) {
      if (!validNames.has(key)) delete tab.params[key];
    }
    tab.title = doc.title || "Untitled";
    showChanges();
    composeAndRender(true);
    effort = performance.now() - started;
  }

  /** Puts another version of the text in the editor, which can be undone. */
  function replaceSource(next: string) {
    editor.edit(replaceText(source.value, next, editor.selections().slice(-1)));
  }

  /** The same from outside the text, which is one step to undo too. */
  let isChanging = false;
  function changeSource(next: string) {
    if (next === source.value) return;
    isChanging = true;
    editor.edit(replaceText(source.value, next, editor.selections().slice(-1)), { focus: false });
    isChanging = false;
    update();
  }

  /** Follows what is typed: at once if that is quick enough, and otherwise the colours at once and the rest later. */
  function updateWhileTyping() {
    if (isChanging) return;
    if (effort < SLOW) return update();
    showChanges();
    clearTimeout(waiting);
    waiting = window.setTimeout(update, PAUSE);
    doc = parseDocument(source.value, { isBlock });
    editor.setTokens(tokenizeSchematic(source.value, { doc, isBlock }), []);
  }

  /** Problems show under the text, or with the scene if the text is not there. */
  function placeMessages() {
    if (mode === "source" && layout.sideShown) $("side-panel").append($("messages"));
    else $("work").append($("messages"));
  }

  function nameTab() {
    // The help names itself, after its topic.
    if (route === "help") return;
    const page = route === "browse" ? "Browse" : isOpen() ? tab.title : "Untitled";
    document.title = `${page} · Redstone TextSchematics`;
  }

  /** Set once there is something to show. */
  let isReady = false;
  function applyRoute(next: Page) {
    flight.stop();
    route = next;
    document.body.dataset.route = route;
    if (isReady) nameTab();
    renderTabs();
    // At the start there is no schematic yet to mark as the one on show.
    browser.setVisible(route === "browse" && isReady);
    if (route !== "viewer") return layout.restore();
    placeMessages();
    editor.refresh();
    viewer.highlight(null);
    describeCamera();
    viewer.draw();
  }

  const unknownLink = (path: string) => status.fail(`There is no schematic at "${path}".`);

  const accountDialog = createAccountDialog(() => ({
    text: source.value,
    path: shown()?.path,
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

  const exportButton = element("button", "Export Litematica");
  exportButton.type = "button";
  setTip(exportButton, "Download this schematic for the Litematica mod");
  exportButton.addEventListener("click", () =>
    manage(async () => {
      if (!scene.cells.length) throw new Error("There is nothing to export yet.");
      // Few need this, so it is only loaded for those who do.
      const { createLitematic } = await import("./library/litematic");
      const [, ...names] = inferSavePath(source.value).split("/");
      const name = `${names.join("-")}.litematic`;
      const title = doc.title || "Untitled";
      download(
        name,
        await createLitematic(scene, { title, author: doc.attributes.author?.join(", ") }),
      );
      return `Downloaded ${name}. Litematica looks for it in Minecraft's "schematics" folder.`;
    }),
  );

  function placeActions(entry: Entry | undefined): HTMLElement[] {
    if (!entry) return [exportButton];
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

    if (origin === "shipped")
      return [copyLink, ...(savesInPlace(entry) ? [saveCopy] : []), exportButton];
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
        exportButton,
      ];
    }
    if (path.startsWith("@")) {
      const remove = () => (origin === "online" ? removeAdded(path) : removeFromLocalLibrary(path));
      return [
        say(`Added from ${by}`),
        copyLink,
        exportButton,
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
      exportButton,
      confirmButton("Delete", "Really delete?", () =>
        manage(remove, "Deleted. The text is still here, until you close the tab."),
      ),
    ];
  }

  $("new-build").addEventListener("click", () => {
    select(workspace.add(NEW_BUILD_TEMPLATE, "New build"));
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
    const verb = known?.key === shown()?.key ? "updates" : "replaces";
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
    const saved = tab;
    if (online) {
      await saveOnline(path, text);
      // It would hide the one online.
      removeFromLocalLibrary(path);
    } else saveToLocalLibrary(path, text);
    Object.assign(saved, { entry: findEntry(path), path, savedText: text });
    showChanges();
    // Something else can be on show by now, as the server takes a while.
    if (saved !== tab) return `Saved "${path}".`;
    picker.show(tab.entry);
    setLink();
    return online
      ? `Saved "${path}" online. The link in the address bar works for everyone.`
      : `Saved "${path}" in this browser.`;
  }

  /** Saves to where the schematic came from, and asks where to if you cannot change it there. */
  function saveShown() {
    const text = source.value;
    const entry = shown();
    if (!entry || !savesInPlace(entry)) return askWhereToSave();
    const { path, origin } = entry;
    if (isMine(entry)) return void manage(() => save(path, text, origin === "online"));
    void manage(() => saveToFile(path, text), `Saved to schematics/${path}.txt.`);
  }
  window.addEventListener("keydown", (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
    if (event.key.toLowerCase() !== "s") return;
    // Also without anything to save, as the browser would save the page.
    event.preventDefault();
    if (event.repeat || route !== "viewer" || !isOpen()) return;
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

  const canvas = $("canvas");
  let downPos: [number, number] | null = null;
  /** Whether the last press was a click, and not a drag. */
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
    clicked = true;

    const block = pick(event.offsetX, event.offsetY);
    if (mode === "build") return build.click(block, event.shiftKey || event.ctrlKey);

    // Jump the caret directly to the clicked block's cell (or placing `insert`).
    if (!block) return clearCaretHighlight();
    const span = findSpanForBlock(block, scene.instances, false);
    if (!span) return;
    // For slice cells with trailing note numbers (e.g. `Bt:u 1`), land right after the block token.
    const caretPos = block.provenance?.cellSpan
      ? span.start + (source.value.slice(span.start, span.end).match(/^\S+/)?.[0].length ?? 0)
      : span.start;
    compare(false);
    source.focus({ preventScroll: true });
    source.setSelectionRange(caretPos, caretPos);
    editor.scrollToOffset(caretPos);
    syncCaretHighlight();
  });

  canvas.addEventListener("dblclick", (event) => {
    if (mode !== "build" || !clicked || viewer.flying) return;
    build.doubleClick(pick(event.offsetX, event.offsetY));
  });

  // Through the depth of the parts at the pointer, as scrolling alone zooms.
  let lastStep = 0;
  let isAltUsed = false;
  window.addEventListener("keyup", (event) => {
    // Else the browser goes to its menu.
    if (event.key === "Alt" && isAltUsed) event.preventDefault();
    if (event.key === "Alt") isAltUsed = false;
  });
  canvas.addEventListener(
    "wheel",
    (event) => {
      tooltip.hide();
      if (mode !== "build" || !event.altKey || viewer.flying) return;
      event.preventDefault();
      isAltUsed = true;
      const by = Math.sign(event.deltaY || event.deltaX);
      if (!by || event.timeStamp - lastStep < STEP_PAUSE) return;
      lastStep = event.timeStamp;
      const block = pick(event.offsetX, event.offsetY);
      build.deepen(block, by > 0 ? 1 : -1);
      pointAt(block, event);
    },
    { passive: false },
  );

  canvas.addEventListener("pointermove", (event) => {
    if (viewer.flying) return;
    if (event.buttons) return tooltip.hide();
    pointAt(pick(event.offsetX, event.offsetY), event);
  });

  /** The block at a place on the canvas. The pointer goes through what is locked. */
  const pick = (x: number, y: number) => viewer.pick(x, y, pointable);

  /** Outlines and describes the block under the pointer, or under the crosshair. */
  function pointAt(block: PlacedBlock | undefined, at: { clientX: number; clientY: number }) {
    const part = mode === "build" && !viewer.flying ? build.around(block) : undefined;
    if (part) {
      const list = part.blocks();
      viewer.highlightComponent(part.key, list);
    } else viewer.highlight(block ?? null);

    highlightNotes(block?.cell.notes ?? []);
    if (block) showNotes(block, at);
    else tooltip.hide();
    if (block)
      showHud($("block-hud"), [
        ...describeBlock(block, part?.label),
        ...(part?.goesDeeper ? [{ value: "Alt + scroll for a smaller part" }] : []),
      ]);
    else if (mode === "source" || viewer.flying) showHud($("block-hud"), []);
    else describeCamera();
  }

  canvas.addEventListener("pointerleave", () => {
    if (viewer.flying) return;
    tooltip.hide();
    viewer.highlight(null);
    highlightNotes([]);
    showHud($("block-hud"), []);
  });

  /** Whether a key is for the scene, and not for a field, a list or a dialog. */
  const isForScene = ({ target }: Event) =>
    route === "viewer" &&
    isOpen() &&
    !viewer.flying &&
    !document.querySelector("dialog[open], :popover-open") &&
    (target === canvas || target === document.body);

  window.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || route !== "viewer" || !isOpen() || viewer.flying) return;
    if (document.querySelector("dialog[open], :popover-open")) return;
    const target = event.target as HTMLElement;
    if (target.matches("input:not([type=range], [type=checkbox]), textarea, select")) return;
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
      // The text has its own.
      if (key !== "z" && key !== "y") return;
      event.preventDefault();
      if (key === "y" || event.shiftKey) editor.redo();
      else editor.undo();
      if (waiting) update();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (mode !== "build") return;
    if (event.key === "Escape" && build.canEscape) {
      event.preventDefault();
      build.escape();
    } else if (event.key === "Delete" && !target.closest("[role=tablist]") && !tab.build.slice) {
      event.preventDefault();
      build.remove();
    }
  });

  // On the scene: F to focus and Enter to look inside, and to move what is selected the arrow keys as the camera is
  // turned, and PageUp and PageDown. With Shift that goes 5 blocks at a time.
  window.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || !isForScene(event)) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key.toLowerCase() === "f") return $("focus").click();
    if (mode !== "build" || tab.build.slice) return;
    if (event.key === "Enter" && build.canEnter) {
      event.preventDefault();
      return build.enterSelected();
    }
    const step = event.shiftKey ? 5 : 1;
    let delta: Vec | null = null;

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

    if (delta && build.nudge(delta)) event.preventDefault();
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
    if (mode === "source") layout.showSide();
    else return showInText({ start: offset, end: offset });
    compare(false);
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

  const stageClasses = $("stage").classList;
  function describeCamera() {
    $("flight").hidden = !viewer.flying;
    stageClasses.toggle("flying", viewer.flying);
    renderTools();
    if (viewer.flying || window.matchMedia("(hover: none)").matches) return;
    // Until a block takes its place.
    const moves = viewer.flat ? ["Drag to pan"] : ["Drag to orbit", "Shift + drag to pan"];
    const lines =
      mode === "source"
        ? ["Point at a block for details", ...moves, "Scroll to zoom"]
        : tab?.build.slice
          ? ["Double-click beside it to go back out"]
          : [
              "Click a part to select it",
              "Double-click to look inside",
              ...(tab?.build.inside ? ["Double-click beside it to go back out"] : []),
              ...moves,
              "Scroll to zoom",
            ];
    showHud(
      $("block-hud"),
      lines.map((value) => ({ value })),
    );
  }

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
  setUpSettings({
    onHoverStyle: (style, width) => viewer.setHoverStyle(style, width),
    onHitboxes: (show) => viewer.setHitboxes(show),
    onShading: (shading) => {
      viewer.setShading(shading);
      previewViewer.setShading(shading);
      build.setShading(shading);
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
      itemIcon = itemIcons(resources);
      build.setResources(resources);
      composeAndRender(false);
    } catch (error) {
      vtToggle.checked = !useVt;
      status.fail(error);
    } finally {
      vtToggle.disabled = false;
      $("stage-loader").hidden = true;
    }
  });

  /** The families of which the variants are loaded. */
  const withVariants = new Set<string>();
  const picker = createPicker({
    async onVariant(entry) {
      const at = tab;
      const other = workspace.of(entry);
      if (other) return select(other);
      if (!(await mayDiscard(at)) || at !== tab) return;
      const text = plainBreaks(entry.text);
      const { path } = entry;
      Object.assign(at, freshView(), { entry, path, savedText: text, editor: newState(text) });
      show(at);
      setLink();
    },
    loadVariants,
    actions: placeActions,
  });
  onCatalogChange(() => {
    for (const one of workspace.tabs) {
      if (one.path === undefined) continue;
      const next = findEntry(one.path);
      const isGone = !next && one.entry !== undefined;
      // The text is nowhere else then.
      if (isGone) Object.assign(one, { entry: undefined, path: undefined, savedText: "" });
      if (!next) continue;
      const isUntouched = !hasChanges(one);
      const text = plainBreaks(next.text);
      Object.assign(one, { entry: next, savedText: text });
      // Changed elsewhere, such as on the server or in the file.
      if (!isUntouched || text === textOf(one)) continue;
      if (one === tab) changeSource(text);
      else one.editor = newState(text);
    }
    if (isOpen()) {
      picker.show(tab.entry);
      setLink();
      // What it imports may have changed.
      update();
    }
    showChanges();
  });

  viewer.enableControls();
  showMode();
  applyRoute(route);
  const back = await finishSignIn();
  const last = workspace.restore();
  // Signing in stores everything that is open too, but not if there was no room for it.
  if (back?.open && !workspace.tabs.some(({ editor: { text } }) => text === back.open!.text)) {
    const { path, text } = back.open;
    const entry = path === undefined ? undefined : await findShared(path);
    const one = entry ? tabFor(entry) : workspace.add(NEW_BUILD_TEMPLATE, "Untitled");
    one.editor = newState(text);
  }
  isReady = true;
  document.body.classList.remove("starting");
  $("stage-loader").hidden = true;
  // Signing in leads back to the page it started from.
  await followAddress();
  if (back) followHelp();
  browser.prepare();
  if (back?.problem) accountDialog.show(back.problem);
  else if (back && account()) status.say(`Signed in as ${account()!.user.name}.`);
  // The library from the last visit is there already, so a server that is away does no harm.
  else if (account()) refreshLibrary().catch(console.warn);

  // The texts that somebody else shares come from the server again, to see whether they are still the same.
  for (const { path, entry } of workspace.tabs)
    if (path?.startsWith("@") && !entry)
      void findShared(path).then((found) => {
        const one = found && workspace.of(found);
        if (!found || !one) return;
        one.savedText = plainBreaks(found.text);
        if (one === tab) picker.show(found);
        showChanges();
      });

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

  /** Shows what the address leads to. */
  async function followAddress() {
    const address = currentAddress();
    const { view, path, mode: asked } = parseRoute();
    if (asked) setMode(asked, { remember: false });
    applyRoute(view);
    if (view !== "viewer") return;
    let next = workspace.find(currentVisit().tab);
    if (!next && path !== undefined) {
      const entry = await findShared(path);
      if (address !== currentAddress()) return;
      if (entry) next = tabFor(entry);
      else unknownLink(path);
    }
    next ??= isOpen() ? tab : (last ?? workspace.tabs[0] ?? tabFor(findPath(FIRST)!));
    if (next !== tab) show(next);
    setLink();
    renderTabs();
  }
  onNavigate(followAddress);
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
