// Editing a slice: one of its layers as a grid, with the scene beside it and the blocks to choose from in the side panel.
import { tip } from "../ui/tips";
import type { ComposeOptions } from "../language/compose";
import type { DocumentNode, SliceNode } from "../language/ast";
import { kindOf, type Note } from "../language/cell";
import { getBlockPropertyGroups, readCellProperties, splitRider } from "../language/cell-props";
import { isBlock, blockstateSchema, type ResourcePack } from "../minecraft/resources";
import type { PlacedBlock, Vec } from "../minecraft/blocks";
import { Viewer } from "../scene/viewer";
import { drawing, escape, make } from "../ui/elements";
import type { Tooltip } from "../ui/tooltip";
import { createBlockMenu, type Choice } from "./block-menu";
import {
  addLayer,
  addNote,
  addSymbol,
  EMPTY,
  gridOf,
  isEmpty,
  insertLine,
  keepPlace,
  removeLayer,
  removeLines,
  setCells,
  shiftBetween,
  type CellChange,
  type GridCell,
  type Growth,
} from "./edits";
import { createModifiers, wayOf, type ChosenCell } from "./modifiers";
import { askNote, type NoteChoice } from "./note-dialog";
import { askMove } from "./move-dialog";
import { inTheWay, keyOf, moveCells, type MoveOptions, type Place } from "./move-cells";
import { planeOf } from "./options";
import type { PartNode, PartsModel } from "./parts-model";
import { LOOK, placeOf, readSlice, SAY, WAYS, type SliceCell } from "./slice-scene";
import type { BuildState } from "./state";
import { askSymbol } from "./symbol-dialog";
import { legendOf, namesIn, type LegendRow, type SymbolUse } from "./symbols";

type Layout = "beside" | "below" | "only";

const LAYOUT_KEY = "slice-layout";
/** How large a cell can be, in pixels. */
const [SMALLEST, LARGEST] = [12, 96];
/** How large it is at most to begin with. */
const COMFORTABLE = 56;
const SVG = "http://www.w3.org/2000/svg";

/** All slices in the text, in the order they are written: an edit of one leaves them in the same order. */
export function slicesIn(doc: DocumentNode): SliceNode[] {
  const inline = [...doc.subcomponents, ...(doc.build ? [doc.build] : [])].flatMap(({ items }) =>
    items.filter((item) => item.kind === "slice"),
  );
  const own = doc.subcomponents.flatMap(({ slices = [] }) => slices);
  return [...new Set([...doc.slices, ...own, ...inline])].sort(
    (a, b) => a.span.start - b.span.start,
  );
}

/**
 * Changes cells of a slice, with a new symbol if there is one. If the slice grows, the blocks that it had stay where
 * they were.
 */
export function writeCells(
  text: string,
  doc: DocumentNode,
  slice: SliceNode,
  layer: number,
  places: Place[],
  change: CellChange,
  parse: (text: string) => DocumentNode,
  added?: { symbol: string; block: string },
): { text: string; growth: Growth } {
  const nth = slicesIn(doc).findIndex(({ span }) => span.start === slice.span.start);
  const { text: written, growth } = setCells(text, slice, layer, places, change);
  let next = written;
  if (nth >= 0 && Object.values(growth).some(Boolean)) {
    const after = parse(next);
    next = keepPlace(next, after, slicesIn(after)[nth], growth);
  }
  if (added) next = addSymbol(next, parse(next), added.symbol, added.block);
  return { text: next, growth };
}

export interface SliceEditorOptions {
  resources: ResourcePack;
  isActive: () => boolean;
  state: () => BuildState;
  text: () => string;
  doc: () => DocumentNode;
  model: () => PartsModel;
  /** What the schematic is composed with. */
  compose: () => ComposeOptions;
  parse: (text: string) => DocumentNode;
  apply: (text: string) => void;
  /** The blocks of the copy of a part that is on show. */
  placed: (node: PartNode) => PlacedBlock[];
  notes: () => ReadonlyMap<number, Note>;
  /** What a note says there is in a block. */
  contentsHtml: (note: Note) => string;
  notesHtml: (block: PlacedBlock) => string;
  symbolUse: () => SymbolUse;
  allBlocks: () => string[];
  itemOf: (id: string) => string | undefined;
  icon: (id: string) => string;
  titleOf: (id: string) => string;
  itemIcon: (id: string, potion?: string) => string;
  tooltip: Tooltip;
  /** Which copy of a part is on show, with buttons to go to the others. */
  copies: (node: PartNode) => HTMLElement | undefined;
  /** Other cells are selected, or it shows another layer. */
  onSelect: () => void;
  onClose: () => void;
  say: (text: string) => void;
}

/** How much of the height the bar over the bottom of the grid takes. */
const BAR = 56;

/** `box` is for the grid, `menuBox` for the blocks to choose from and `mods` for what can be set about the cells. */
export function createSliceEditor(
  box: HTMLElement,
  menuBox: HTMLElement,
  mods: HTMLElement,
  cb: SliceEditorOptions,
) {
  const canvas = make("canvas");
  /** A picture of the blocks that are being moved. */
  const ghost = make("canvas", { class: "slice-ghost", hidden: true });
  const lines = document.createElementNS(SVG, "svg");
  const stage = make(
    "div",
    {
      class: "slice-stage",
      tabindex: 0,
      role: "application",
      "aria-label":
        "The cells of the slice. The arrow keys go to another cell, with Shift to select more. With Ctrl they move what is selected. Delete empties the cells.",
    },
    canvas,
    ghost,
    lines,
  );
  const bar = make("header", { class: "slice-bar" });
  const reset = make(
    "button",
    { type: "button", ...tip("Fit the slice to the window"), click: () => fit() },
    drawing("M4 4v6h6M4.500 10a8 8 0 1 1-.4 4.500"),
    "Reset",
  );
  const step = (by: number, label: string, keys: string, icon: string) =>
    make(
      "button",
      {
        type: "button",
        ...tip(label, { keys }),
        "aria-label": label,
        click: () => setLayer(layerNow() + by),
      },
      drawing(icon),
    );
  const before = step(-1, "The layer before", "Page Up", "M15 5l-7 7 7 7");
  const after = step(1, "The next layer", "Page Down", "M9 5l7 7-7 7");
  const layerName = make("span", { "aria-live": "polite" });
  const layers = make(
    "div",
    { class: "slice-layers", role: "group", "aria-label": "Layer" },
    before,
    layerName,
    after,
  );
  const tools = make(
    "div",
    { class: "toolbar", role: "toolbar", "aria-label": "View of the slice" },
    reset,
    layers,
  );
  box.append(bar, stage, tools);
  const viewer = new Viewer(canvas, cb.resources);

  let node: PartNode | undefined;
  let slice: SliceNode;
  let grid: GridCell[][] = [];
  let cells: SliceCell[][] = [];
  let legend: LegendRow[] = [];
  const chosen = new Set<string>();
  let anchor: Place | undefined;
  let head: Place | undefined;
  let pointed: Place | undefined;
  let dragging: "select" | "move" | "carry" | undefined;
  /** How far the selection is from where it was, while it is being moved. */
  let carried: Place | undefined;
  let showSymbols = localStorage.getItem("slice-symbols") === "1";
  /** How large a cell is, and where the first one is, in pixels. */
  let scale = 0;
  let left = 0;
  let top = 0;
  /** The layer that is on show. */
  let drawn = 0;
  /** What was read for the grid, to only do that again when it changes. */
  let read = "";
  let layout = (localStorage.getItem(LAYOUT_KEY) as Layout | null) ?? "beside";

  const layerNow = () => cb.state().slice?.layer ?? 0;
  /** The first layer that is edited, and the one after the last. */
  const range = () => {
    const all = node?.layers;
    return all ? [all[0], all.at(-1)! + 1] : [0, slice.layers.length];
  };
  const places = (): Place[] =>
    [...chosen]
      .map((key) => key.split(",").map(Number) as Place)
      .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cellAt = (row: number, col: number): GridCell => grid[row]?.[col] ?? EMPTY;
  const blockAt = (row: number, col: number) =>
    cells[layerNow()]?.find((cell) => cell.row === row && cell.col === col)?.block;

  function infoOf([row, col]: Place): ChosenCell {
    const cell = cellAt(row, col);
    if (isEmpty(cell)) return cell;
    const symbolOf = (token: string) => token.match(/^[\w-]+/)?.[0] ?? token;
    const named = (symbol: string) =>
      legend.find((one) => one.symbol === symbol)?.block ?? (isBlock(symbol) ? symbol : undefined);
    const symbol = symbolOf(cell.token);
    const here = blockAt(row, col)?.cell;
    const [, token] = splitRider(cell.token);
    const rides = token && ((here?.frame ?? here?.cart ?? here?.mob)?.id ?? named(symbolOf(token)));
    return {
      ...cell,
      symbol,
      id: here?.id ?? named(symbol),
      ...(token && rides && { rider: { id: rides, token } }),
    };
  }

  const menu = createBlockMenu(menuBox, {
    allBlocks: cb.allBlocks,
    itemOf: cb.itemOf,
    icon: cb.icon,
    titleOf: cb.titleOf,
    onPick: (choice, at) => void put(choice, at),
  });
  const modifiers = createModifiers(mods, {
    schemaOf: blockstateSchema,
    icon: cb.icon,
    titleOf: cb.titleOf,
    itemIcon: cb.itemIcon,
    say: cb.say,
    onChange: (change) => write((cell) => change(infoOf([cell.row, cell.col]))),
    onAddNote: (at) => void putNote(at),
  });

  /** The notes at the end of the text, also those that no block has yet. */
  const notes = (): NoteChoice[] =>
    cb.doc().notes.map(({ number, text }) => {
      const note = cb.notes().get(number);
      const kind = note?.inventory ? "Inventory" : note?.passengers ? "Mobs in a boat" : "Contents";
      return { number, text: text || kind, contents: note ? cb.contentsHtml(note) : "" };
    });
  async function putNote(at: HTMLElement) {
    const isSame = node;
    const filled = places()
      .map((place) => cellAt(...place))
      .filter((cell) => !isEmpty(cell));
    const others = notes().filter(({ number }) =>
      filled.some((cell) => !cell.notes.includes(number)),
    );
    const picked = await askNote(others, at);
    if (picked === undefined || node !== isSame) return;
    const added =
      typeof picked === "string" ? addNote(cb.text(), cb.doc(), picked) : { number: picked };
    write(
      (cell) =>
        isEmpty(cell)
          ? cell
          : {
              token: cell.token,
              notes: [...new Set([...cell.notes, added.number])].sort((a, b) => a - b),
            },
      undefined,
      typeof picked === "string" ? picked : undefined,
    );
  }

  // ---- changes

  /** Whether the text changes because of what is set here, which has moved the grid along already. */
  let isOwn = false;
  function write(
    change: CellChange,
    added?: { symbol: string; block: string },
    note?: string,
    at = places(),
  ) {
    const { text: written, growth } = writeCells(
      cb.text(),
      cb.doc(),
      slice,
      layerNow(),
      at,
      change,
      cb.parse,
      added,
    );
    const text = note ? addNote(written, cb.parse(written), note).text : written;
    follow([growth.top, growth.left]);
    isOwn = true;
    if (text !== cb.text()) cb.apply(text);
    isOwn = false;
  }

  /** Lets the same cells stay selected, and stay where they are on the screen, if they get another row or column. */
  function follow([down, right]: Place) {
    if (!down && !right) return;
    const move = ([row, col]: Place): Place => [row + down, col + right];
    const all = places().map(move);
    chosen.clear();
    for (const place of all) chosen.add(keyOf(...place));
    anchor &&= move(anchor);
    head &&= move(head);
    left -= right * scale;
    top -= down * scale;
  }

  /** Puts a block in the cells that are selected. */
  async function put({ symbol, block }: Choice, at: HTMLElement) {
    if (!chosen.size) return cb.say("Select one or more cells first.");
    if (symbol === null) return write(() => EMPTY);
    if (symbol) return fill(symbol, block ?? "");
    if (!block) return;
    const isSame = node;
    const scope = {
      legend,
      names: namesIn(cb.doc()),
      use: cb.symbolUse(),
      isBlock,
      titleOf: cb.titleOf,
    };
    const next = await askSymbol(block, scope, cb.icon(block), at);
    if (next && node === isSame) fill(next, block, { symbol: next, block });
    stage.focus({ preventScroll: true });
  }

  function fill(symbol: string, block: string, added?: { symbol: string; block: string }) {
    const kind = kindOf(block);
    const dirs = kind && !kind.optional ? kind.dirs : "";
    // What needs a direction points the way the block before it did, or else to the right.
    const usual = [
      ...Object.values(WAYS[planeOf(slice)]).map((way) => way[0]),
      ...dirs.split(""),
    ].find((dir) => dirs.includes(dir));
    write((cell) => {
      if (cell.token.match(/^[\w-]+/)?.[0] === symbol) return cell;
      const before = cell.token.match(/^[\w-]+:([neswud])/)?.[1];
      const dir = before && dirs.includes(before) ? before : usual;
      return { token: dirs ? `${symbol}:${dir}` : symbol, notes: cell.notes };
    }, added);
  }

  // ---- moving what is selected

  /** Shows it at another place, before it is there. */
  function carry(by: Place) {
    if (!carried) {
      const ratio = canvas.width / stage.clientWidth;
      ghost.width = canvas.width;
      ghost.height = canvas.height;
      const context = ghost.getContext("2d")!;
      context.fillStyle = getComputedStyle(stage).backgroundColor;
      for (const [row, col] of places()) {
        if (isEmpty(cellAt(row, col))) continue;
        const [x, y] = [left + col * scale, top + row * scale].map((n) => Math.round(n * ratio));
        const size = Math.round(scale * ratio);
        context.fillRect(x, y, size, size);
        context.drawImage(canvas, x, y, size, size, x, y, size, size);
      }
    }
    carried = by;
    ghost.hidden = false;
    ghost.style.translate = `${by[1] * scale}px ${by[0] * scale}px`;
    draw();
  }
  function letGo() {
    carried = undefined;
    ghost.hidden = true;
    draw();
  }

  /** Moves what is selected, and asks what to do with other blocks that are there. */
  async function move(by: Place) {
    const [down, right] = by;
    const all = places();
    const blocks = inTheWay(cellAt, all, by);
    let options: MoveOptions | undefined = { how: "replace", withEmpty: false };
    if (blocks.length) {
      carry(by);
      const count = new Map<string, number>();
      for (const place of blocks) {
        const { id, symbol = "" } = infoOf(place);
        const name = id ? cb.titleOf(id) : symbol;
        count.set(name, (count.get(name) ?? 0) + 1);
      }
      const names = [...count].map(([name, times]) => (times > 1 ? `${times} × ${name}` : name));
      const { left: x, top: y } = stage.getBoundingClientRect();
      const [rows, cols] = [0, 1].map((i) => all.map((place) => place[i]! + by[i]!));
      const target = new DOMRect(
        x + left + Math.min(...cols!) * scale,
        y + top + Math.min(...rows!) * scale,
        (Math.max(...cols!) - Math.min(...cols!) + 1) * scale,
        (Math.max(...rows!) - Math.min(...rows!) + 1) * scale,
      );
      const [text, isSame] = [cb.text(), node];
      const asksEmpty = inTheWay(cellAt, all, by, true).length > blocks.length;
      options = await askMove(names.join(", "), asksEmpty, {
        getBoundingClientRect: () => target,
      });
      stage.focus({ preventScroll: true });
      if (cb.text() !== text || node !== isSame) options = undefined;
    }
    letGo();
    if (!options) return;
    const after = moveCells(cellAt, all, by, options);
    const shift = ([row, col]: Place): Place => [row + down, col + right];
    chosen.clear();
    for (const place of all.map(shift)) chosen.add(keyOf(...place));
    anchor &&= shift(anchor);
    head &&= shift(head);
    write(
      ({ row, col, ...cell }) => after.get(keyOf(row, col)) ?? cell,
      undefined,
      undefined,
      [...after.keys()].map((key) => key.split(",").map(Number) as Place),
    );
    renderSelection();
    if (head) show(head);
  }

  // ---- selecting

  function selected() {
    draw();
    renderSelection();
    cb.onSelect();
  }
  function area([a, b]: Place, [c, d]: Place) {
    const keys: string[] = [];
    for (let row = Math.min(a, c); row <= Math.max(a, c); row++)
      for (let col = Math.min(b, d); col <= Math.max(b, d); col++) keys.push(keyOf(row, col));
    return keys;
  }
  function choose(place: Place, { extend = false, toggle = false } = {}) {
    if (extend && anchor) {
      chosen.clear();
      for (const key of area(anchor, place)) chosen.add(key);
    } else {
      if (!toggle) chosen.clear();
      if (!chosen.delete(keyOf(...place))) chosen.add(keyOf(...place));
      anchor = place;
    }
    head = place;
    selected();
  }
  function clear() {
    chosen.clear();
    anchor = head = undefined;
    selected();
  }
  /** The cell at the pointer, which can be outside of the slice, but not outside of what is on show. */
  function placeAt({ clientX, clientY }: { clientX: number; clientY: number }): Place {
    const { left: x, top: y } = stage.getBoundingClientRect();
    const within = (at: number, size: number) => Math.max(0, Math.min(size - 1, at));
    return [
      Math.floor((within(clientY - y, stage.clientHeight) - top) / scale),
      Math.floor((within(clientX - x, stage.clientWidth) - left) / scale),
    ];
  }

  function setLayer(layer: number) {
    const state = cb.state();
    const [first, end] = range();
    if (!state.slice) return;
    state.slice.layer = Math.max(first, Math.min(end - 1, layer));
    pointed = undefined;
    render();
    cb.onSelect();
  }

  // ---- drawing

  function fit() {
    const { clientWidth: width, clientHeight: height } = stage;
    if (!width || !height || !grid.length) return;
    const [rows, cols] = [grid.length + 2, grid[0].length + 2];
    scale = Math.max(
      SMALLEST,
      Math.min(COMFORTABLE, (width - 24) / cols, (height - 24 - BAR) / rows),
    );
    left = width / 2 - (grid[0].length * scale) / 2;
    top = (height - BAR) / 2 - (grid.length * scale) / 2;
    draw();
  }

  function look() {
    const { clientWidth: width, clientHeight: height } = stage;
    if (!width || !height || !scale) return;
    const across = (width / 2 - left) / scale;
    const down = (height / 2 - top) / scale;
    const plane = planeOf(slice);
    const middle: Vec =
      plane === "xz"
        ? [across, 0.5, down]
        : plane === "zy"
          ? [0.5, grid.length - down, across]
          : [across, grid.length - down, 0.5];
    viewer.frameFlat(LOOK[plane], [middle, middle], height / scale);
  }

  function shape(tag: string, attributes: Record<string, string | number>, text?: string) {
    const one = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attributes)) one.setAttribute(name, String(value));
    if (text !== undefined) one.textContent = text;
    return one;
  }

  /** The edges around cells, with a tint in them. */
  function outline(list: Place[], name: string) {
    const all = new Set(list.map((place) => keyOf(...place)));
    let edges = "";
    let inside = "";
    for (const [row, col] of list) {
      const [x, y] = [left + col * scale, top + row * scale];
      inside += `M${x} ${y}h${scale}v${scale}h${-scale}z`;
      if (!all.has(keyOf(row - 1, col))) edges += `M${x} ${y}h${scale}`;
      if (!all.has(keyOf(row + 1, col))) edges += `M${x} ${y + scale}h${scale}`;
      if (!all.has(keyOf(row, col - 1))) edges += `M${x} ${y}v${scale}`;
      if (!all.has(keyOf(row, col + 1))) edges += `M${x + scale} ${y}v${scale}`;
    }
    return [
      shape("path", { d: inside, class: `${name} inside` }),
      shape("path", { d: edges, class: name }),
    ];
  }

  /** Shows which way a block faces. */
  function arrow([row, col]: Place) {
    const { id, token } = infoOf([row, col]);
    if (!id || !kindOf(id)?.dirs) return [];
    const { facing } = readCellProperties(id, token, blockstateSchema(id));
    const way = facing && wayOf(planeOf(slice), facing);
    if (!way) return [];
    const [x, y] = [left + (col + 0.5) * scale, top + (row + 0.5) * scale];
    if (way === "to" || way === "from")
      return [
        shape("circle", { cx: x, cy: y, r: 5, class: "way" }),
        way === "to"
          ? shape("circle", { cx: x, cy: y, r: 1, class: "way" })
          : shape("path", { d: `M${x - 3} ${y - 3}l6 6m0-6l-6 6`, class: "way" }),
      ];
    const turn = { right: 0, down: 90, left: 180, up: 270 }[way];
    const reach = scale * 0.24;
    return [
      shape("path", {
        d: `M${-reach} 0H${reach}m-5-5 5 5-5 5`,
        transform: `translate(${x} ${y}) rotate(${turn})`,
        class: "way",
      }),
    ];
  }

  function draw() {
    if (!node || !scale || !stage.clientWidth) return;
    look();
    // It goes on around the slice, up to the edges of what is on show.
    const { clientWidth: width, clientHeight: height } = stage;
    let edges = "";
    for (let x = left - Math.ceil(left / scale) * scale; x < width; x += scale)
      edges += `M${x} 0V${height}`;
    for (let y = top - Math.ceil(top / scale) * scale; y < height; y += scale)
      edges += `M0 ${y}H${width}`;
    const parts: SVGElement[] = [shape("path", { d: edges, class: "lines" })];
    grid.forEach((line, row) =>
      line.forEach(({ token, notes }, col) => {
        const x = left + col * scale;
        const y = top + row * scale;
        // What has no block to show is there as it is in the text.
        if (token !== "." && (showSymbols || !blockAt(row, col))) {
          const size = Math.max(9, Math.min(13, (scale * 1.6) / token.length));
          const at = { x: x + scale / 2, y: y + scale - 4, "font-size": size, class: "token" };
          parts.push(shape("text", at, token));
        }
        if (notes.length && scale >= 22) {
          const at = { x: x + scale - 3, y: y + 11, class: "note" };
          parts.push(shape("text", at, notes.join(",")));
        }
      }),
    );
    if (carried) {
      // Where it was, for as far as it is not there any more.
      const there = new Set(places().map(([r, c]) => keyOf(r + carried![0], c + carried![1])));
      const gone = places().filter((place) => !there.has(keyOf(...place)));
      parts.push(...outline(gone, "gone").slice(0, 1));
    }
    if (pointed && !dragging && !carried) parts.push(...outline([pointed], "pointed"));
    const [down, right] = carried ?? [0, 0];
    const all = places();
    const shown = all.map(([row, col]): Place => [row + down, col + right]);
    if (all.length) parts.push(...outline(shown, "chosen"));
    if (!carried) for (const place of all.slice(0, 100)) parts.push(...arrow(place));
    if (pointed && !carried && !chosen.has(keyOf(...pointed))) parts.push(...arrow(pointed));
    lines.replaceChildren(...parts);
  }

  function renderSelection() {
    const all = places().map(infoOf);
    menu.render(
      legend,
      all.map(({ symbol }) => symbol),
    );
    modifiers.render(all, planeOf(slice), notes());
    stage.ariaDescription = all.length === 1 ? (all[0].id ?? "Empty") : `${all.length} cells`;
  }

  /** Which layer is on show, for a slice that has more than one. */
  function drawLayers() {
    const [first, end] = range();
    const layer = layerNow();
    layers.hidden = end - first < 2;
    before.ariaDisabled = String(layer <= first);
    after.ariaDisabled = String(layer >= end - 1);
    const labels = node!.layers ? [] : (slice.layerLabels ?? []);
    const label = labels.findLast(({ from }) => from <= layer);
    layerName.replaceChildren(
      `Layer ${layer - first + 1} of ${end - first}`,
      // All of them are there, so that it is as wide for each and the buttons stay where they are.
      ...labels.map((one) =>
        make("small", { class: one === label ? "muted" : "muted other" }, one.text),
      ),
    );
  }
  function drawBar() {
    drawLayers();
    const symbols = make("input", { type: "checkbox" });
    symbols.checked = showSymbols;
    symbols.addEventListener("change", () => {
      showSymbols = symbols.checked;
      localStorage.setItem("slice-symbols", showSymbols ? "1" : "0");
      draw();
    });
    const layouts: Array<[Layout, string]> = [
      ["beside", "3D beside"],
      ["below", "3D below"],
      ["only", "Only the slice"],
    ];
    const more = make(
      "button",
      {
        type: "button",
        "aria-haspopup": "menu",
        ...tip("Rows, columns and layers"),
        "aria-label": "Rows, columns and layers",
        click: () => openMenu(more.getBoundingClientRect()),
      },
      "⋯",
    );
    const focused = (document.activeElement as HTMLElement | null)?.closest(
      ".slice-bar button",
    )?.textContent;
    const focusedLabel = document.activeElement?.ariaLabel;
    bar.replaceChildren(
      make("h2", {}, node!.label),
      make("span", { class: "muted" }, `${grid[0].length} × ${grid.length}`),
      ...[cb.copies(node!)].filter((one) => one instanceof HTMLElement),
      more,
      make("label", tip("Show what each cell is in the text"), symbols, "Symbols"),
      make(
        "div",
        { class: "segments", role: "group", "aria-label": "Where the 3D view is" },
        ...layouts.map(([value, text]) =>
          make(
            "button",
            {
              type: "button",
              "aria-pressed": value === layout,
              click: () => {
                layout = value;
                localStorage.setItem(LAYOUT_KEY, value);
                arrange();
                drawBar();
              },
            },
            text,
          ),
        ),
      ),
      make(
        "button",
        {
          type: "button",
          class: "primary-btn",
          ...tip("Back to the scene", { keys: "Escape" }),
          click: cb.onClose,
        },
        "Done",
      ),
    );
    if (focused !== undefined)
      [...bar.querySelectorAll("button")]
        .find((one) => one.textContent === focused && one.ariaLabel === focusedLabel)
        ?.focus({ preventScroll: true });
  }

  const actions = make("div", { id: "slice-menu", popover: "auto", role: "menu" });
  document.body.append(actions);
  function openMenu({ left: x, bottom: y }: { left: number; bottom: number }) {
    const all = places().filter(
      ([row, col]) => row >= 0 && col >= 0 && row < grid.length && col < grid[0].length,
    );
    const rows = all.map(([row]) => row);
    const cols = all.map(([, col]) => col);
    const none = !all.length;
    const resize = (next: string) => {
      chosen.clear();
      anchor = head = undefined;
      cb.apply(next);
    };
    const insert = (what: "row" | "column", index: number) => () =>
      resize(insertLine(cb.text(), slice, what, index));
    const take = (what: "row" | "column", indexes: number[], count: number) => {
      const several = new Set(indexes).size;
      return [
        several > 1 ? `Remove ${several} ${what}s` : `Remove the ${what}`,
        none || several >= count,
        () => resize(removeLines(cb.text(), slice, what, indexes)),
      ] as [string, boolean, () => void];
    };
    const layer = layerNow();
    type Choice = [text: string, disabled: boolean, run: () => void] | undefined;
    // Moving blocks makes room in one layer. This does it for all of them.
    const inserts: Choice[] = [
      ["Insert a row above, in all layers", none, insert("row", Math.min(...rows))],
      ["Insert a column to the left, in all layers", none, insert("column", Math.min(...cols))],
      undefined,
    ];
    const choices: Choice[] = [
      ...(slice.layers.length > 1 ? inserts : []),
      take("row", rows, grid.length),
      take("column", cols, grid[0].length),
      undefined,
      [
        "Add a layer after this one",
        Boolean(node!.layers),
        () => {
          const next = addLayer(cb.text(), slice, layer);
          cb.state().slice!.layer = layer + 1;
          cb.apply(next);
        },
      ],
      [
        "Remove this layer",
        slice.layers.length < 2,
        () => {
          const next = removeLayer(cb.text(), slice, layer);
          cb.state().slice!.layer = Math.max(0, layer - 1);
          cb.apply(next);
        },
      ],
    ];
    actions.replaceChildren(
      ...choices.map((choice) =>
        choice
          ? make(
              "button",
              {
                type: "button",
                role: "menuitem",
                disabled: choice[1],
                click: () => {
                  actions.hidePopover();
                  stage.focus({ preventScroll: true });
                  choice[2]();
                },
              },
              choice[0],
            )
          : make("hr"),
      ),
    );
    actions.showPopover();
    actions.style.left = `${Math.max(8, Math.min(x, window.innerWidth - actions.offsetWidth - 8))}px`;
    actions.style.top = `${Math.max(8, Math.min(y + 4, window.innerHeight - actions.offsetHeight - 8))}px`;
    actions.querySelector<HTMLElement>("button:enabled")?.focus();
  }
  actions.addEventListener("keydown", (event) => {
    const all = [...actions.querySelectorAll<HTMLElement>("button:enabled")];
    const at = all.indexOf(event.target as HTMLElement);
    const to = { ArrowUp: at - 1, ArrowDown: (at + 1) % all.length, Home: 0, End: -1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    all.at(to)!.focus();
  });

  /** Puts the scene where it goes beside the grid. */
  function arrange() {
    document.body.classList.toggle("editing-slice", node !== undefined);
    box.parentElement!.dataset.slice = node ? layout : "none";
  }

  function tell(event: PointerEvent) {
    if (!pointed) return cb.tooltip.hide();
    const { id, symbol, token } = infoOf(pointed);
    if (!symbol) return cb.tooltip.hide();
    const states: string[] = [];
    if (id) {
      const schema = blockstateSchema(id);
      const now = readCellProperties(id, token, schema);
      const { primary, more } = getBlockPropertyGroups(id, schema);
      for (const { name, defaultValue } of [...primary, ...more]) {
        const value = now[name];
        if (value === undefined) continue;
        const words = name.replaceAll("_", " ");
        const way = wayOf(planeOf(slice), value);
        if (name === "facing") states.push(`Faces ${value}${way ? `, ${SAY[way]}` : ""}`);
        else if (value === (schema.defaults[name] ?? defaultValue)) continue;
        else states.push(value === "true" ? words : `${words}: ${value.replaceAll("_", " ")}`);
      }
    }
    const block = blockAt(...pointed);
    const html =
      `<div><b>${escape(id ? cb.titleOf(id) : symbol)}</b> <code>${escape(token)}</code></div>` +
      states.map((state) => `<div class="muted">${escape(state)}</div>`).join("") +
      (block ? cb.notesHtml(block) : "");
    const { left: x, top: y } = stage.getBoundingClientRect();
    const [row, col] = pointed;
    const [cellLeft, cellTop] = [x + left + col * scale, y + top + row * scale];
    const around = {
      left: cellLeft,
      top: cellTop,
      right: cellLeft + scale,
      bottom: cellTop + scale,
    };
    cb.tooltip.show(html, around, event.clientX, event.clientY);
  }

  // ---- mouse and keys

  // It gets the focus from the app too, which shows an outline even after a click.
  document.addEventListener("pointerdown", () => stage.classList.add("clicked"), true);
  document.addEventListener("keydown", () => stage.classList.remove("clicked"), true);
  let last = { x: 0, y: 0 };
  let moved = false;
  /** Where the selection was picked up. */
  let start: Place = [0, 0];
  stage.addEventListener("pointerdown", (event) => {
    // This closes the dialog about where it is moved to.
    if (carried) return;
    stage.focus({ preventScroll: true });
    cb.tooltip.hide();
    last = { x: event.clientX, y: event.clientY };
    moved = false;
    stage.setPointerCapture(event.pointerId);
    if (event.button !== 0) return void (dragging = "move");
    const place = placeAt(event);
    const toggle = event.ctrlKey || event.metaKey;
    const isPlain = !toggle && !event.shiftKey && !event.altKey;
    if (isPlain && canCarry(place)) {
      start = place;
      return void (dragging = "carry");
    }
    choose(place, { extend: event.shiftKey, toggle });
    if (!toggle) dragging = "select";
  });
  stage.addEventListener("pointermove", (event) => {
    if (dragging === "move") {
      const [x, y] = [event.clientX - last.x, event.clientY - last.y];
      if (!moved && Math.hypot(x, y) < 4) return;
      moved = true;
      left += x;
      top += y;
      last = { x: event.clientX, y: event.clientY };
      return draw();
    }
    if (carried && !dragging) return;
    const place = placeAt(event);
    const isOther = place.join() !== pointed?.join();
    pointed = place;
    if (!dragging) stage.classList.toggle("on-chosen", canCarry(place));
    if (dragging === "carry") {
      const by: Place = [place[0] - start[0], place[1] - start[1]];
      if (isOther && (carried || by[0] || by[1])) carry(by);
      return;
    }
    if (dragging && isOther) return choose(place, { extend: true });
    if (isOther) draw();
    if (!dragging) tell(event);
  });
  /** Whether it is on a selection with blocks, which can be moved. */
  const canCarry = (place: Place) =>
    chosen.has(keyOf(...place)) && places().some((one) => !isEmpty(cellAt(...one)));
  const drop = () => {
    dragging = undefined;
    draw();
  };
  stage.addEventListener("pointerup", () => {
    const was = dragging;
    drop();
    if (was !== "carry") return;
    // Without going anywhere it was a click, which selects only that cell.
    if (!carried) choose(start);
    else if (carried[0] || carried[1]) {
      // Not at once, as this click would close a dialog that opens during it.
      const by = carried;
      setTimeout(() => void move(by));
    } else letGo();
  });
  stage.addEventListener("pointercancel", () => {
    drop();
    letGo();
  });
  stage.addEventListener("pointerleave", () => {
    pointed = undefined;
    cb.tooltip.hide();
    draw();
  });
  stage.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    if (moved) return;
    const place = placeAt(event);
    if (!chosen.has(keyOf(...place))) choose(place);
    openMenu({ left: event.clientX, bottom: event.clientY });
  });
  stage.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      if (carried) return;
      cb.tooltip.hide();
      const { left: x, top: y } = stage.getBoundingClientRect();
      const [atX, atY] = [event.clientX - x, event.clientY - y];
      const next = Math.max(SMALLEST, Math.min(LARGEST, scale * Math.exp(-event.deltaY * 0.0012)));
      left = atX - ((atX - left) * next) / scale;
      top = atY - ((atY - top) * next) / scale;
      scale = next;
      draw();
    },
    { passive: false },
  );
  stage.addEventListener("keydown", (event) => {
    const by = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[
      event.key
    ];
    const isCtrl = event.ctrlKey || event.metaKey;
    if (carried) {
      // Until it is let go, there is only going back.
      if (event.key !== "Escape") return;
      dragging = undefined;
      letGo();
    } else if (by && isCtrl) {
      if (canCarry(places()[0] ?? [0, 0])) void move(by as Place);
    } else if (by && !event.altKey) {
      const [row, col] = head ?? [0, 0];
      const [down, right] = head ? by : [0, 0];
      const next: Place = [row + down, col + right];
      choose(next, { extend: event.shiftKey });
      show(next);
    } else if (event.key === "Delete" || event.key === "Backspace") {
      if (chosen.size) write(() => EMPTY);
    } else if (event.key === "Escape" && chosen.size) clear();
    else if (isCtrl && event.key.toLowerCase() === "a") {
      chosen.clear();
      for (const key of area([0, 0], [grid.length - 1, grid[0].length - 1])) chosen.add(key);
      anchor = [0, 0];
      selected();
    } else if (event.key === "PageUp" || event.key === "PageDown")
      setLayer(layerNow() + (event.key === "PageUp" ? -1 : 1));
    else if (event.key === "/") menu.search();
    else return;
    event.preventDefault();
    event.stopPropagation();
  });

  /** Moves the grid as far as it takes to see a cell. */
  function show([row, col]: Place) {
    const { clientWidth, clientHeight } = stage;
    const [x, y] = [left + col * scale, top + row * scale];
    left += Math.max(0, -x) - Math.max(0, x + scale - clientWidth);
    top += Math.max(0, -y) - Math.max(0, y + scale - clientHeight + BAR);
    draw();
  }

  let size = "";
  new ResizeObserver(() => {
    if (!node || !stage.clientWidth) return;
    const now = [stage.clientWidth, stage.clientHeight].join();
    if (now === size) return;
    size = now;
    fit();
  }).observe(stage);

  /** Shows the slice as it is now. */
  function render() {
    const state = cb.state();
    // In the text there is no slice to edit.
    const target =
      state.slice && cb.isActive() ? cb.model().byPath.get(state.slice.path) : undefined;
    if (!state.slice || !target?.slice) {
      if (node) {
        node = undefined;
        read = "";
        chosen.clear();
        anchor = head = pointed = undefined;
        dragging = undefined;
        letGo();
        cb.tooltip.hide();
      }
      box.hidden = true;
      arrange();
      return;
    }
    const isOther = node?.path !== target.path;
    node = target;
    slice = target.slice;
    const [first, end] = range();
    state.slice.layer = Math.max(first, Math.min(end - 1, state.slice.layer));
    const before = grid;
    grid = gridOf(slice)[state.slice.layer];
    if (isOther) {
      chosen.clear();
      anchor = head = undefined;
    } else if (!isOwn && layerNow() === drawn) follow(shiftBetween(before, grid));
    drawn = layerNow();
    box.hidden = false;
    arrange();

    const key = [cb.text(), JSON.stringify(cb.compose().paramOverrides), target.path].join("\n");
    if (key !== read) {
      read = key;
      const placed = cb.placed(target);
      cells = readSlice(cb.doc(), target, slice, cb.compose(), placed);
      const known = new Map(
        cells.flat().flatMap(({ block }) => {
          const symbol = block.provenance?.legendSymbol;
          return symbol ? [[symbol, block.cell.id] as const] : [];
        }),
      );
      legend = legendOf(cb.text(), cb.doc(), target, known);
    }
    const place = (row: number, col: number) => placeOf(planeOf(slice), grid.length, row, col);
    const blocks = (cells[state.slice.layer] ?? []).map(({ row, col, block }) => ({
      ...block,
      pos: place(row, col),
    }));
    // The corner that is the furthest from the first place there is.
    const [side, last] = [place(0, grid[0].length - 1), place(grid.length - 1, grid[0].length - 1)];
    const size = side.map((v, i) => Math.max(v, last[i]!) + 1) as Vec;
    viewer.setBlocks(size, "side", blocks);
    drawBar();
    if (isOther || !scale) fit();
    else draw();
    renderSelection();
  }

  return {
    render,
    /** The places in the text of the cells that are selected. */
    get spans(): Set<number> {
      const rows = node && slice.layers[layerNow()];
      return new Set(
        rows ? places().flatMap(([row, col]) => rows[row]?.cells[col]?.span.start ?? []) : [],
      );
    },
    /** Selects the cell at a place in the text, if it is in this slice. */
    selectSpan(start: number | undefined, toggle = false) {
      if (!node || start === undefined) return false;
      for (const [layer, rows] of slice.layers.entries())
        for (const [row, { cells: line }] of rows.entries()) {
          const col = line.findIndex(({ span }) => span.start === start);
          if (col < 0) continue;
          if (layer !== layerNow()) {
            chosen.clear();
            setLayer(layer);
          }
          choose([row, col], { toggle });
          show([row, col]);
          return true;
        }
      return false;
    },
    /** Lets go of the cells that are selected, if there are any. */
    clear() {
      if (!chosen.size) return false;
      clear();
      return true;
    },
    setResources(resources: ResourcePack) {
      viewer.setResources(resources);
      menu.refresh();
      read = "";
    },
    setShading: viewer.setShading.bind(viewer),
    focus: () => stage.focus({ preventScroll: true }),
  };
}
