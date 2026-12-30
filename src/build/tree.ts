// The tree of the parts of a schematic, in the side panel. An import is one row, as what is in it has a tab of its own.
import { tip } from "../ui/tips";
import { drawEye, drawLock, type Lock, type Sight } from "../panels/parts";
import { drawing, make } from "../ui/elements";
import type { PartKind, PartNode, PartsModel } from "./parts-model";

export const KIND_ICONS: Record<PartKind, string> = {
  whole: "M12 3 4 7.5v9l8 4.5 8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9",
  subcomponent: "M12 3 4 7.5v9l8 4.5 8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9",
  slice: "M4 4h16v16H4zM4 9.3h16M4 14.6h16M9.300 4v16M14.600 4v16",
  shape: "M12 4l8 5.500-3 9.500H7L4 9.500z",
  import: "M5 5h6M5 5v14h14v-6M13 4h7v7M20 4l-9 9",
  block: "M5 5h14v14H5z",
  layers: "M12 4 3 9l9 5 9-5zM3 14l9 5 9-5",
};
/** A subcomponent that is one slice looks like that slice, as that is what opens. */
export const iconOf = ({ kind, slice }: PartNode) =>
  drawing(KIND_ICONS[kind === "subcomponent" && slice ? "slice" : kind]);
export const KIND_NAMES: Record<PartKind, string> = {
  whole: "Schematic",
  subcomponent: "Subcomponent",
  slice: "Slice",
  shape: "Shape",
  import: "Another schematic",
  block: "Block",
  layers: "Layers of a slice",
};

interface Options {
  tree: HTMLElement;
  sightOf: (path: string) => Sight | undefined;
  onEye: (path: string, alone: boolean) => void;
  /** Nothing for a part without blocks. */
  lockOf: (path: string) => Lock | undefined;
  onLock: (path: string) => void;
  /** `adds` is for one more, and `through` for all from the last one up to this. */
  onSelect: (node: PartNode, how: { adds: boolean; through: boolean }) => void;
  onEnter: (node: PartNode) => void;
  /** The pointer is on a part, or on none. */
  onPoint: (node: PartNode | undefined) => void;
}

export interface TreeState {
  open: Set<string>;
  selected: readonly string[];
  inside: string;
}

export function createTree(options: Options) {
  const { tree, sightOf, onEye, lockOf, onLock, onSelect, onEnter, onPoint } = options;
  let model: PartsModel | undefined;
  let state: TreeState | undefined;
  /** The rows on show, from top to bottom. */
  let rows: PartNode[] = [];
  let focused = "";

  const rowOf = (path: string) => tree.children[rows.findIndex((node) => node.path === path)];

  function toggle(node: PartNode, open: boolean) {
    if (!state || !node.children.length) return;
    if (open) state.open.add(node.path);
    else state.open.delete(node.path);
    draw();
  }

  function row(node: PartNode, level: number): HTMLElement {
    const { path, label, kind, copies, children } = node;
    const { open, selected, inside } = state!;
    const isOpen = open.has(path);
    // The whole of it is always unfolded.
    const fold = path ? make("span", { class: "tree-fold" }) : undefined;
    fold?.addEventListener("click", (event) => {
      if (!children.length) return;
      event.stopPropagation();
      toggle(node, !isOpen);
    });
    const sight = path ? sightOf(path) : undefined;
    const eye = make("button", { type: "button", class: "part-eye", tabindex: -1 });
    eye.addEventListener("click", (event) => {
      event.stopPropagation();
      onEye(path, event.altKey);
    });
    if (sight) drawEye(eye, label, sight);
    const lock = path ? lockOf(path) : undefined;
    const padlock = make("button", { type: "button", class: "part-lock", tabindex: -1 });
    padlock.addEventListener("click", (event) => {
      event.stopPropagation();
      onLock(path);
    });
    if (lock) drawLock(padlock, label, lock);
    else padlock.classList.add("nothing");
    const box = make(
      "div",
      {
        role: "treeitem",
        class: "tree-row",
        style: `--level: ${level}`,
        ...tip(label, { more: kind === "import" ? `From ${node.from}` : undefined }),
        tabindex: path === focused ? 0 : -1,
        "aria-level": level + 1,
        "aria-selected": selected.includes(path),
        "aria-expanded": children.length ? isOpen || !path : null,
        "aria-current": path !== "" && path === inside ? "location" : null,
      },
      fold,
      iconOf(node),
      make("span", { class: "tree-name" }, label),
      copies === 1 ? "" : make("small", { class: "muted" }, copies ? `×${copies}` : "not placed"),
      sight && eye,
      sight && padlock,
    );
    box.classList.toggle("out-of-sight", sight === "hidden");
    box.addEventListener("click", ({ ctrlKey, metaKey, shiftKey, detail }) => {
      const adds = ctrlKey || metaKey;
      // Each click draws the rows again, so there is no row left to get a `dblclick`.
      if (detail === 2 && focused === path && !adds && !shiftKey) return onEnter(node);
      focused = path;
      onSelect(node, { adds, through: shiftKey });
    });
    box.addEventListener("pointerenter", () => onPoint(node));
    box.addEventListener("pointerleave", () => onPoint(undefined));
    return box;
  }

  function draw() {
    if (!model || !state) return;
    const hadFocus = tree.contains(document.activeElement);
    const { open } = state;
    rows = [];
    const drawn: HTMLElement[] = [];
    const visit = (node: PartNode, level: number) => {
      rows.push(node);
      drawn.push(row(node, level));
      if (open.has(node.path)) for (const child of node.children) visit(child, level + 1);
    };
    if (!model.byPath.has(focused)) focused = "";
    // Without parts, such as with a single slice, there is only the whole of it.
    const { root } = model;
    for (const node of root.children.length ? root.children : [root]) visit(node, 0);
    if (!rows.some(({ path }) => path === focused)) focused = rows[0].path;
    const { scrollTop } = tree;
    tree.replaceChildren(...drawn);
    tree.scrollTop = scrollTop;
    const at = rowOf(focused) as HTMLElement | undefined;
    if (at) at.tabIndex = 0;
    if (hadFocus) at?.focus({ preventScroll: true });
  }

  tree.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    const at = rows.findIndex(({ path }) => path === focused);
    const node = rows[at];
    if (!node || !state) return;
    const isOpen = state.open.has(node.path);
    const go = (next: PartNode | undefined) => {
      if (!next) return;
      focused = next.path;
      onSelect(next, { adds: false, through: event.shiftKey });
      rowOf(next.path)?.scrollIntoView({ block: "nearest" });
    };
    if (event.key === "ArrowDown") go(rows[at + 1]);
    else if (event.key === "ArrowUp") go(rows[at - 1]);
    else if (event.key === "Home") go(rows[0]);
    else if (event.key === "End") go(rows.at(-1));
    else if (event.key === "ArrowRight") {
      if (node.children.length && !isOpen && node.path) toggle(node, true);
      else if (node.children.length) go(rows[at + 1]);
    } else if (event.key === "ArrowLeft") {
      if (isOpen) toggle(node, false);
      else go(node.parent);
    } else if (event.key === "Enter") onEnter(node);
    else return;
    event.preventDefault();
    event.stopPropagation();
  });

  return {
    render(nextModel: PartsModel, nextState: TreeState) {
      model = nextModel;
      state = nextState;
      draw();
    },
    /** Unfolds what is around a part, and scrolls to it. */
    reveal(path: string) {
      if (!model || !state) return;
      for (let node = model.byPath.get(path)?.parent; node?.path; node = node.parent)
        state.open.add(node.path);
      focused = path;
      draw();
      rowOf(path)?.scrollIntoView({ block: "nearest" });
    },
    /** The parts from one row to another, as they are on show. */
    between(from: string, to: string): PartNode[] {
      const [a, b] = [from, to]
        .map((one) => rows.findIndex(({ path }) => path === one))
        .sort((x, y) => x - y);
      return a < 0 ? [] : rows.slice(a, b + 1);
    },
  };
}
