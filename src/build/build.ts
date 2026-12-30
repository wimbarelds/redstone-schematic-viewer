// Build: working on a schematic by its parts, rather than by its text. The tree of parts, where you are in it, what is
// selected and what can be done with that. All changes are changes to the text.
import { tip, type TipExtra } from "../ui/tips";
import type { DocumentNode, InsertNode, Span } from "../language/ast";
import {
  addInsertToDocument,
  deleteItems,
  groupBuildItemsIntoSubcomponent,
  nudgeInserts,
  suggestSubcomponentName,
} from "../language/ast-edit";
import { PART_SEPARATOR, type ComposedScene, type PlacedInstance } from "../language/compose";
import type { Value } from "../language/expr";
import type { PlacedBlock, Vec } from "../minecraft/blocks";
import type { ResourcePack } from "../minecraft/resources";
import type { Shading } from "../deepslate/renderer";
import type { Parts } from "../panels/parts";
import {
  createLazyPictures,
  picture,
  type Drawing,
  type Previews,
  type PreviewScene,
} from "../scene/previews";
import { drawing, make } from "../ui/elements";
import { createAddDialog } from "./add-dialog";
import { createDetails, field } from "./details";
import { duplicateItem, moveItem } from "./edits";
import { hasKey } from "./options";
import {
  canEnter,
  childAt,
  isIn,
  pathTo,
  readParts,
  sliceIn,
  spotOf,
  type PartNode,
  type PartsModel,
  type Spot,
} from "./parts-model";
import { createSliceEditor, type SliceEditorOptions } from "./slice-editor";
import type { BuildState } from "./state";
import { createTree, iconOf } from "./tree";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function boundsOf(blocks: PlacedBlock[]) {
  if (!blocks.length) return undefined;
  const low: Vec = [Infinity, Infinity, Infinity];
  const high: Vec = [-Infinity, -Infinity, -Infinity];
  for (const { pos } of blocks) {
    pos.forEach((v, i) => {
      low[i] = Math.min(low[i]!, v);
      high[i] = Math.max(high[i]!, v + 1);
    });
  }
  return { low, high };
}

/** How long the card lets clicks through after it appeared, in ms, as the second of a double click may be on its way. */
const DOUBLE_CLICK = 500;

export interface BuildOptions extends Pick<
  SliceEditorOptions,
  | "resources"
  | "text"
  | "doc"
  | "compose"
  | "parse"
  | "apply"
  | "notesHtml"
  | "contentsHtml"
  | "symbolUse"
  | "allBlocks"
  | "itemOf"
  | "icon"
  | "titleOf"
  | "itemIcon"
  | "tooltip"
  | "say"
> {
  isActive: () => boolean;
  state: () => BuildState;
  scene: () => ComposedScene;
  /** All blocks, also of parts that are not on show. */
  blocks: () => PlacedBlock[];
  onShow: () => PlacedBlock[];
  parts: Pick<Parts, "sightOf" | "toggle" | "lockOf" | "lock" | "asWritten">;
  resolve: (path: string) => DocumentNode | undefined;
  /** The scene has to show something else. With `goes` the camera goes there. */
  onView: (goes: boolean) => void;
  /** A slice is going to be edited, for which the side panel has to be there. */
  onEdit: () => void;
  /** Something else is selected. */
  onSelect: () => void;
  /** The pointer is on a part, or on none. */
  onPoint: (blocks: PlacedBlock[], key: string) => void;
  openSchematic: (path: string) => void;
  showInText: (span: Span) => void;
  previews: Previews;
  setPreviewScene: (scene: PreviewScene | null) => void;
  resetPreviewCamera: () => void;
}

export type Build = ReturnType<typeof createBuild>;

export function createBuild(cb: BuildOptions) {
  let model: PartsModel;
  /** Changes with every edit, for what only has to be drawn again then. */
  let version = 0;
  const { state } = cb;
  const nodeOf = (path: string) => model?.byPath.get(path);
  const chosenNodes = () =>
    state()
      .selected.map(nodeOf)
      .filter((node) => node !== undefined);
  const primary = () => chosenNodes().at(-1);
  const level = () => nodeOf(state().inside) ?? model.root;
  /** A block that is repeated is one part, such as a floor. Of the others, it is about one of the copies. */
  const hasCopies = ({ kind, copies }: PartNode) => copies > 1 && kind !== "block";
  const spot = (node: PartNode, copy?: number): Spot => {
    const { path, at } = spotOf(node, state().chosen);
    return { path, at: at.with(-1, hasCopies(node) ? (copy ?? at.at(-1)) : undefined) };
  };

  // ---- what is where

  const blocksOf = (node: PartNode) => {
    const at = spot(node);
    return cb.blocks().filter((block) => isIn(block, at));
  };

  /** What a double click on a part opens to edit: the slice that it is, with the first of its layers. */
  function sliceTo(node: PartNode | undefined) {
    const target = node && node.kind !== "whole" ? sliceIn(node) : node && sliceIn(node);
    return target?.slice && target.copies > 0 ? target : undefined;
  }

  /** The parts that a block is in, from right inside the one that you are in to the smallest. */
  function partsAt(block: PlacedBlock | undefined) {
    const list: PartNode[] = [];
    let path = state().inside;
    while (block) {
      const node = nodeOf(childAt(block, path)?.path ?? "");
      if (!node?.path) break;
      list.push(node);
      ({ path } = node);
    }
    return list;
  }
  /** How many parts deep the pointer is, which starts over at another part. */
  let deep = 0;
  let deepIn: string | undefined;
  function partAt(block: PlacedBlock | undefined) {
    const list = partsAt(block);
    if (list[0]?.path !== deepIn) deep = 0;
    deepIn = list[0]?.path;
    return list[Math.min(deep, list.length - 1)];
  }
  /** The copy of a part that a block is in. */
  const spotAt = (node: PartNode, { copies }: PlacedBlock): Spot => ({
    path: node.path,
    at: pathTo(node).map((one, i) => (hasCopies(one) ? copies?.[i] : undefined)),
  });
  let pointed: { key: string; blocks: PlacedBlock[] } = { key: "", blocks: [] };

  // ---- the panels

  const tree = createTree({
    tree: $("build-tree"),
    sightOf: cb.parts.sightOf,
    onEye: cb.parts.toggle,
    lockOf: cb.parts.lockOf,
    onLock: (path) => cb.parts.lock(path),
    onSelect(node, { adds, through }) {
      const { slice } = state();
      if (slice?.path === node.path) return;
      const level = levelWith(node);
      if (slice || level !== state().inside) {
        Object.assign(state(), { slice: undefined, inside: level });
        select([node.path], node);
        return cb.onView(true);
      }
      const { selected } = state();
      const last = selected.at(-1);
      if (through && last !== undefined) {
        const list = tree
          .between(last, node.path)
          .filter(({ parent }) => parent === node.parent)
          .map(({ path }) => path);
        return select([...new Set([...list.filter((path) => path !== node.path), node.path])]);
      }
      if (!adds) return select([node.path], node);
      select(
        selected.includes(node.path)
          ? selected.filter((path) => path !== node.path)
          : [...selected, node.path],
      );
    },
    onEnter: open,
    onPoint(node) {
      const list = node?.path ? blocksOf(node) : [];
      cb.onPoint(list, list.length ? `part:${node!.path}` : "");
    },
  });

  const button = (text: string, run: () => void, about: TipExtra = {}, className = "") =>
    make(
      "button",
      { type: "button", ...tip(about.keys ? text : "", about), class: className, click: run },
      text,
    );

  /** Which of the copies is on show, with buttons to go to the others. */
  function copies(node: PartNode) {
    if (!hasCopies(node)) return undefined;
    const now = Math.min(state().chosen.get(node.path) ?? 0, node.copies - 1);
    const go = (by: number) => () => {
      state().chosen.set(node.path, (now + by + node.copies) % node.copies);
      render();
      const isAround = pathTo(level()).includes(node);
      if (isAround) cb.onView(true);
      else cb.onSelect();
    };
    const step = (by: number, label: string, icon: string) =>
      make(
        "button",
        { type: "button", ...tip(label), "aria-label": label, click: go(by) },
        drawing(icon),
      );
    return make(
      "div",
      { class: "copies", role: "group", "aria-label": "Copy" },
      step(-1, "The copy before", "M15 5l-7 7 7 7"),
      make("span", {}, `${now + 1} of ${node.copies}`),
      step(1, "The next copy", "M9 5l7 7-7 7"),
    );
  }

  const card = $("part-details");
  const details = createDetails(card, {
    text: cb.text,
    doc: cb.doc,
    apply: change,
    onLock: ({ path }, locked) => cb.parts.asWritten(path, locked),
    copies,
    resolve: cb.resolve,
    paramsOf({ item }) {
      const visit = (list: PlacedInstance[]): Record<string, Value> | undefined => {
        for (const one of list) {
          if (one.astNode === item) return one.resolvedParams;
          const inside = visit(one.children);
          if (inside) return inside;
        }
        return undefined;
      };
      return visit(cb.scene().instances) ?? {};
    },
    buttons(node) {
      const list: HTMLElement[] = [];
      const slice = sliceTo(node);
      if (slice) list.push(button("Edit slice", () => editSlice(slice), {}, "primary-btn"));
      if (node.from) list.push(button("Open in its own tab", () => cb.openSchematic(node.from!)));
      else if (canEnter(node) && node.path !== state().inside && (!slice || node.children.length))
        list.push(button("Look inside", () => enter(node.path)));
      const written = node.defines ?? node.item;
      if (written) list.push(button("Show in source text", () => cb.showInText(written.span)));
      const { item, owner } = node;
      if (!item || !owner) return list;
      list.push(
        button("Duplicate", () => duplicate([node])),
        button("Remove", () => remove(), { keys: "Delete" }, "danger-btn"),
      );
      const at = owner.items.indexOf(item);
      if (hasKey(owner.options, "stack") || owner.items.length > 1) {
        const move = (by: -1 | 1, label: string, icon: string) => {
          const moved = moveItem(cb.text(), owner, at, by);
          return make(
            "button",
            {
              type: "button",
              ...tip(label),
              "aria-label": label,
              disabled: !moved,
              click: () => moved && change(moved.text, [[node.parent!.path, moved.index]]),
            },
            drawing(icon),
          );
        };
        list.push(
          move(-1, "Earlier in the list", "M12 19V5M6 11l6-6 6 6"),
          move(1, "Later in the list", "M12 5v14M6 13l6 6 6-6"),
        );
      }
      return list;
    },
  });

  /** For several parts at once. */
  function renderSeveral(nodes: PartNode[]) {
    const movable = nodes.filter(({ item }) => item?.kind === "insert");
    const rows = (["x", "y", "z"] as const).map((axis, i) =>
      field(
        `Move along ${axis}`,
        make(
          "div",
          { class: "segments" },
          ...[-5, -1, 1, 5].map((step) =>
            button(step > 0 ? `+${step}` : String(step), () => {
              const by: Vec = [0, 0, 0];
              by[i] = step;
              nudge(by);
            }),
          ),
        ),
      ),
    );
    const isBuild = nodes.every(({ owner }) => owner?.kind === "build");
    const name = make("input", {
      type: "text",
      value: suggestSubcomponentName(cb.doc(), "group"),
      "aria-label": "Name of the subcomponent",
    });
    const problem = make("p", { class: "error", role: "alert", hidden: true });
    const group = button("Group", () => {
      const doc = cb.doc();
      try {
        const indices = nodes.map(({ item }) => doc.build!.items.indexOf(item!));
        const options = cb.compose();
        const done = groupBuildItemsIntoSubcomponent(cb.text(), doc, indices, name.value, options);
        if (done) change(done.text, [["", done.groupIndex]]);
      } catch (error) {
        problem.hidden = false;
        problem.textContent = error instanceof Error ? error.message : String(error);
      }
    });
    card.hidden = false;
    card.replaceChildren(
      make("header", {}, make("h2", {}, `${nodes.length} parts`)),
      make(
        "div",
        { class: "details-buttons" },
        button("Duplicate", () => duplicate(nodes)),
        button("Remove", () => remove(), { keys: "Delete" }, "danger-btn"),
      ),
      make(
        "div",
        { class: "fields" },
        ...(movable.length ? rows : []),
        isBuild && field("As one part", name, group),
        problem,
      ),
    );
  }

  let wasHidden = true;
  let several = "";
  function renderDetails() {
    const nodes = chosenNodes();
    const isEditing = state().slice !== undefined;
    const key = [version, ...state().selected].join("|");
    if (nodes.length > 1 && !isEditing) {
      details.render(undefined, "");
      if (several !== key || card.hidden) renderSeveral(nodes);
      several = key;
    } else {
      several = "";
      const node = isEditing || nodes[0]?.kind === "whole" ? undefined : nodes[0];
      const at = node && JSON.stringify(spot(node).at);
      details.render(node, [version, at, state().inside].join("|"));
    }
    if (wasHidden && !card.hidden) {
      // A second click at the same place is for the scene behind it.
      card.classList.add("appearing");
      window.setTimeout(() => card.classList.remove("appearing"), DOUBLE_CLICK);
    }
    wasHidden = card.hidden === true;
  }

  const crumbs = $("crumbs");
  function renderCrumbs() {
    const path = pathTo(level());
    crumbs.hidden = !path.length;
    if (!path.length) return crumbs.replaceChildren();
    const parts: HTMLElement[] = [button(model.root.label, () => enter(""))];
    for (const node of path) {
      const isLast = node === path.at(-1);
      parts.push(
        isLast
          ? make("span", { "aria-current": "location" }, node.label)
          : button(node.label, () => enter(node.path)),
      );
      // Of a slice that is edited, this is above the slice.
      const which = isLast && state().slice ? undefined : copies(node);
      if (which) parts.push(which);
    }
    const up = button("Up", leave, { keys: "Escape" });
    up.prepend(drawing("M12 19V5M6 11l6-6 6 6"));
    crumbs.replaceChildren(up, ...parts);
  }

  // ---- the ribbon: what is inside the part that is selected

  const ribbon = $("ribbon");
  /** What is selected from the ribbon, which stays as it was then: a double click needs its card to stay. */
  let picked: { selected: string; from: string } | undefined;
  const selectedKey = () => state().selected.join("|");
  /** The part of which the ribbon shows what is inside: the selected one, or what that is in if it has no parts. */
  function shelf(): PartNode {
    const node = primary();
    if (!node) return level();
    const kept = picked?.selected === selectedKey() ? nodeOf(picked.from) : undefined;
    return kept ?? (node.children.length ? node : (node.parent ?? model.root));
  }
  function pick(paths: string[], node: PartNode) {
    const { path } = shelf();
    select(paths, node, path);
  }
  const pictures = createLazyPictures(ribbon);
  /** Drawn again only if the blocks of the part changed. */
  let drawn = new Map<string, { of: string; url: string }>();

  function* drawPart(node: PartNode): Drawing {
    const blocks = blocksOf(node);
    if (!blocks.length) return null;
    const low = [0, 1, 2].map((i) => Math.min(...blocks.map(({ pos }) => pos[i])));
    const moved = blocks.map((block) => ({
      ...block,
      pos: block.pos.map((n, i) => n - low[i]) as Vec,
    }));
    const of = JSON.stringify(moved.map(({ pos, id, properties }) => [pos, id, properties]));
    const had = drawn.get(node.path);
    if (had?.of === of) return had.url;
    const size = [0, 1, 2].map((i) => Math.max(...moved.map(({ pos }) => pos[i])) + 1) as Vec;
    const url = yield* cb.previews.render({ size, view: "side", blocks: moved }, 168, 112);
    drawn.set(node.path, { of, url });
    return url;
  }

  let ribbonOf = "";
  function renderRibbon() {
    if (ribbon.hidden || !model || !cb.isActive()) return;
    const { selected } = state();
    // What the settings leave out is only in the tree.
    const inside = shelf();
    const { path } = inside;
    const children = inside.children.filter(({ copies }) => copies > 0);
    const key = `${version}|${path}|${JSON.stringify([...state().chosen])}`;
    if (key !== ribbonOf) {
      const isSame = ribbonOf.split("|")[1] === path;
      ribbonOf = key;
      $("ribbon-title").textContent = path ? `Inside ${inside.label}` : "";
      pictures.stop();
      const scrollLeft = isSame ? ribbon.scrollLeft : 0;
      ribbon.replaceChildren(
        ...children.map((node) => {
          const image = make("div", { class: "part-picture" });
          const card = make(
            "button",
            { type: "button", class: "part-card", ...tip(node.label), "data-path": node.path },
            image,
            make("span", { class: "part-kind" }, iconOf(node)),
            make("span", { class: "part-label" }, node.label),
            node.copies > 1 && make("small", { class: "muted" }, `×${node.copies}`),
          );
          card.addEventListener("click", ({ ctrlKey, metaKey }) =>
            ctrlKey || metaKey
              ? pick([...new Set([...state().selected, node.path])], node)
              : pick([node.path], node),
          );
          card.addEventListener("dblclick", () => open(node));
          card.addEventListener("pointerenter", () =>
            cb.onPoint(blocksOf(node), `part:${node.path}`),
          );
          card.addEventListener("pointerleave", () => cb.onPoint([], ""));
          const had = drawn.get(node.path);
          if (had) image.append(picture(had.url));
          pictures.add(image, () => drawPart(node));
          return card;
        }),
      );
      if (!children.length) {
        const slice = sliceTo(inside);
        ribbon.append(
          make(
            "p",
            { class: "muted" },
            slice ? "This is one slice." : "There are no parts in here.",
            slice &&
              make("button", { type: "button", click: () => editSlice(slice) }, "Edit slice"),
          ),
        );
      }
      ribbon.scrollLeft = scrollLeft;
    }
    for (const card of ribbon.querySelectorAll<HTMLElement>(".part-card"))
      card.ariaPressed = String(selected.includes(card.dataset.path!));
  }

  // ---- going around

  /** `from` is the part that the ribbon shows the inside of, if it is selected there. */
  function select(paths: string[], revealed?: PartNode, from?: string) {
    state().selected = paths;
    picked = from === undefined ? undefined : { selected: selectedKey(), from };
    render();
    if (revealed) tree.reveal(revealed.path);
    cb.onSelect();
  }

  /** Where you see a part: where you are, or as far out as it takes. */
  function levelWith({ path }: PartNode) {
    const { inside, slice } = state();
    let level = slice ? slice.from : inside;
    while (level && path !== level && !path.startsWith(level + PART_SEPARATOR))
      level = nodeOf(level)?.parent?.path ?? "";
    return level;
  }

  /** Goes inside a part, or to the whole of it with "". */
  function enter(path: string) {
    const build = state();
    const from = build.inside;
    build.slice = undefined;
    build.inside = path;
    // Outside again, where you were is what is selected.
    build.selected = from.startsWith(path) && from !== path ? [from] : [];
    render();
    cb.onView(true);
    if (path) tree.reveal(path);
  }
  function leave() {
    if (state().slice) closeSlice();
    else if (state().inside) enter(level().parent?.path ?? "");
  }

  function editSlice(node: PartNode) {
    const build = state();
    const { path } = node;
    build.selected = [path];
    build.slice = {
      path,
      layer: node.layers?.[0] ?? 0,
      from: build.slice?.from ?? build.inside,
    };
    build.inside = path;
    cb.onEdit();
    render();
    if (path) tree.reveal(path);
    cb.onView(true);
    slices.focus();
  }

  /** What a double click does: it edits a slice, opens another schematic in its own tab, and goes inside the rest. */
  function open(node: PartNode | undefined) {
    if (!node) return;
    if (node.from) return cb.openSchematic(node.from);
    const slice = sliceTo(node);
    if (slice) return editSlice(slice);
    if (!node.path) return enter("");
    if (canEnter(node)) enter(node.path);
  }

  // ---- changes

  /** Changes the text, and selects the items of a part by their number if those are given. */
  function change(text: string, items?: Array<[parent: string, index: number]>) {
    const before = primary();
    const at = before?.owner?.items.indexOf(before.item!) ?? -1;
    cb.apply(text);
    // A part goes by its name, which may have changed.
    const list =
      items ?? (before && at >= 0 && !nodeOf(before.path) ? [[before.parent!.path, at]] : []);
    const paths = list.flatMap(([parent, index]) => {
      const around = nodeOf(String(parent));
      const owner = around?.children.find((child) => child.owner)?.owner;
      const item = owner?.items[Number(index)];
      return around?.children.find((child) => child.item === item)?.path ?? [];
    });
    if (paths.length) select(paths);
  }

  function remove() {
    const items = chosenNodes().flatMap(({ item }) => item ?? []);
    if (!items.length) return;
    state().selected = [];
    cb.apply(deleteItems(cb.text(), cb.doc(), items));
    select([]);
  }

  /** How far along x copies of parts have to go to be clear of all that is around them. */
  function roomFor(nodes: PartNode[]) {
    const own = boundsOf(nodes.flatMap(blocksOf));
    if (!own) return 0;
    const around = nodes[0]!.parent!.children.flatMap((node) => boundsOf(blocksOf(node)) ?? []);
    // What is inside a part may be turned, so that x is another way there.
    const inside = Boolean(nodes[0]!.parent!.path);
    const wide = [own.high[0] - own.low[0], inside ? own.high[2] - own.low[2] : 0];
    const hits = (by: number) =>
      around.some(({ low, high }) =>
        [0, 1, 2].every((i) => {
          const step = i === 0 ? by : 0;
          return own.low[i]! + step < high[i]! && own.high[i]! + step > low[i]!;
        }),
      );
    let by = Math.max(...wide);
    while (!inside && hits(by)) by++;
    return by;
  }

  function duplicate(of: PartNode[]) {
    // From the last to the first, so that the places of the others stay right.
    const nodes = of
      .filter(({ item }) => item)
      .sort((a, b) => b.item!.span.start - a.item!.span.start);
    if (!nodes.length) return;
    const indices = nodes.map(({ owner, item }) => owner!.items.indexOf(item!));
    const by = roomFor(nodes);
    let text = cb.text();
    for (const { item, owner } of nodes)
      text = duplicateItem(text, item!, hasKey(owner!.options, "stack") ? 0 : by);
    change(
      text,
      nodes.map(({ parent }, i) => {
        // Each copy before it moves it one further.
        const before = nodes.filter(
          (other, k) => other.parent === parent && indices[k] < indices[i],
        ).length;
        return [parent!.path, indices[i] + before + 1];
      }),
    );
  }

  function nudge(by: Vec) {
    const nodes = chosenNodes();
    const inserts = nodes
      .map(({ item }) => item)
      .filter((item): item is InsertNode => item?.kind === "insert");
    if (!inserts.length) return false;
    const { text, skipped } = nudgeInserts(cb.text(), inserts, by);
    if (text !== cb.text()) change(text);
    else if (skipped) cb.say("The position is a formula, so it can only be changed in the text.");
    return true;
  }

  const addDialog = createAddDialog({
    getSource: cb.text,
    getDocument: cb.doc,
    previews: cb.previews,
    setPreviewScene: cb.setPreviewScene,
    resetPreviewCamera: cb.resetPreviewCamera,
    onAdd(target, isLibraryPath) {
      const doc = cb.doc();
      const around = level().defines;
      const into = around?.kind === "subcomponent" ? around : undefined;
      const { origin, size } = cb.scene();
      const options = into?.options ?? (into ? undefined : doc.build?.options);
      const at = into ? [0, 0, 0] : [origin[0] + size[0] + 1, origin[1], origin[2]];
      const text = addInsertToDocument(cb.text(), doc, {
        target,
        isLibraryPath,
        optionsText:
          hasKey(options, "stack") || !cb.scene().cells.length
            ? undefined
            : `{ at: [${at.join(", ")}] }`,
        into,
      });
      const index = (into ?? doc.build)?.items.length ?? 0;
      change(text, [[into ? level().path : "", index]]);
    },
  });
  $("open-add-modal").addEventListener("click", () => addDialog.show());

  const slices = createSliceEditor($("slice-editor"), $("block-menu"), $("cell-details"), {
    ...cb,
    model: () => model,
    placed: blocksOf,
    notes: () => cb.scene().notes,
    copies,
    onSelect: cb.onSelect,
    onClose: closeSlice,
  });
  function closeSlice() {
    const { slice } = state();
    if (slice) enter(slice.from);
    $("canvas").focus({ preventScroll: true });
  }

  /** Drops what is not there any more. */
  function tidy() {
    const build = state();
    if (build.slice && !nodeOf(build.slice.path)?.slice) {
      build.inside = build.slice.from;
      build.slice = undefined;
    }
    while (build.inside && !canEnter(nodeOf(build.inside)))
      build.inside = build.inside.slice(0, Math.max(0, build.inside.lastIndexOf(PART_SEPARATOR)));
    build.selected = build.selected.filter((path) => nodeOf(path));
  }

  function render() {
    if (!cb.isActive()) return slices.render();
    if (!model) return;
    const { open: unfolded, selected, inside } = state();
    tree.render(model, { open: unfolded, selected, inside });
    renderCrumbs();
    renderDetails();
    renderRibbon();
    slices.render();
  }

  return {
    /** Reads the parts of the text as it is now. */
    sync() {
      model = readParts(cb.doc(), cb.scene());
      version++;
      tidy();
      render();
    },
    render,
    renderRibbon,
    enter,
    leave,
    nudge,
    remove,
    /** The part that you are in, or nothing for all of it. */
    get level(): Spot | undefined {
      const node = model && cb.isActive() ? level() : undefined;
      return node?.path ? spot(node) : undefined;
    },
    /** How the blocks go together when the scene is pulled apart. */
    groupOf(blocks: PlacedBlock[]) {
      const path = cb.isActive() ? state().inside : "";
      const parts = new Set<string>();
      const keyOf = (block: PlacedBlock) => {
        const child = childAt(block, path);
        const node = child && nodeOf(child.path);
        return node && hasCopies(node) ? `${child!.path}\t${child!.copy}` : (child?.path ?? "");
      };
      const withCopies = new Set<string>();
      for (const block of blocks) {
        const child = childAt(block, path);
        if (child) parts.add(child.path);
        withCopies.add(keyOf(block));
      }
      // With hundreds of copies of one thing, or with only one thing, that is not of much use.
      const perCopy = withCopies.size > 1 && withCopies.size <= 200;
      if (!perCopy && parts.size < 2) return ({ pos }: PlacedBlock) => `layer ${pos[1]}`;
      return perCopy ? keyOf : (block: PlacedBlock) => childAt(block, path)?.path ?? "";
    },
    /** Whether there is a part selected to look inside of. */
    get canEnter() {
      const node = model && cb.isActive() && !state().slice ? primary() : undefined;
      return node !== undefined && node.path !== state().inside && canEnter(node);
    },
    enterSelected() {
      const node = primary();
      // A slice without parts has nothing to look at but its cells.
      if (node?.from || !node?.children.length) open(node);
      else if (canEnter(node)) enter(node.path);
    },
    /** The blocks of what is selected, to outline them. */
    selectedBlocks(): PlacedBlock[] {
      if (!model) return [];
      const { slice } = state();
      if (slice) {
        const { spans } = slices;
        const node = nodeOf(slice.path);
        if (!node) return [];
        if (!spans.size) return [];
        return blocksOf(node).filter(({ provenance }) =>
          spans.has(provenance?.cellSpan?.start ?? -1),
        );
      }
      return chosenNodes()
        .filter(({ path }) => path)
        .flatMap(blocksOf);
    },
    /** The copy of a part that a block is in, unless it is about single blocks now. */
    around(block: PlacedBlock | undefined) {
      if (!block || state().slice) return undefined;
      const node = partAt(block);
      if (!node) return undefined;
      const at = spotAt(node, block);
      const key = `part:${version}:${JSON.stringify(at)}`;
      const list = partsAt(block);
      const copy = at.at.at(-1);
      return {
        key,
        label:
          list
            .slice(0, list.indexOf(node) + 1)
            .map(({ label }) => label)
            .join(" › ") + (copy === undefined ? "" : `, ${copy + 1} of ${node.copies}`),
        /** Whether there are smaller parts at this block. */
        goesDeeper: node !== list.at(-1),
        blocks() {
          if (pointed.key === key) return pointed.blocks;
          const blocks = cb.onShow().filter((other) => isIn(other, at));
          pointed = { key, blocks };
          return blocks;
        },
      };
    },
    click(block: PlacedBlock | undefined, adds: boolean) {
      if (state().slice && slices.selectSpan(block?.provenance?.cellSpan?.start, adds)) return;
      if (state().slice) return;
      const node = partAt(block);
      if (!block || !node) return adds ? undefined : select([]);
      for (const [i, one] of pathTo(node).entries())
        state().chosen.set(one.path, block.copies?.[i] ?? 0);
      const { selected } = state();
      if (!adds) return select([node.path], node);
      select(
        selected.includes(node.path)
          ? selected.filter((path) => path !== node.path)
          : [...selected, node.path],
      );
    },
    /** Goes into the part at a block, and back out beside the build. */
    doubleClick(block: PlacedBlock | undefined) {
      if (!block) return leave();
      if (state().slice) return;
      const node = partAt(block);
      if (node) open(node);
      // Of a slice without parts, all of it is that slice.
      else if (sliceTo(level())) open(level());
    },
    /** Points at a smaller part that a block is in, or at a larger one. */
    deepen(block: PlacedBlock | undefined, by: 1 | -1) {
      partAt(block);
      deep = Math.max(0, Math.min(partsAt(block).length - 1, deep + by));
    },
    /** Whether there is a step to go back out. */
    get canEscape() {
      if (!model) return false;
      const { slice, selected, inside } = state();
      return slice !== undefined || selected.length > 0 || inside !== "";
    },
    escape() {
      if (state().slice) {
        if (!slices.clear()) closeSlice();
      } else if (state().selected.length) select([]);
      else if (state().inside) leave();
    },
    /** Shows everything with another texture pack. */
    setResources(resources: ResourcePack) {
      drawn = new Map();
      ribbonOf = "";
      addDialog.clearPreviewCache();
      slices.setResources(resources);
      render();
    },
    setShading: (shading: Shading) => slices.setShading(shading),
  };
}
