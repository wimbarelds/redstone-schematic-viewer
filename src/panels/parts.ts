// The tree of the parts that a build is made of, to show and hide them like layers in an image editor.
import { PART_SEPARATOR, type ScenePart } from "../language/compose";

const joinPath = (parent: string, key: string) => (parent ? parent + PART_SEPARATOR + key : key);

/** Whether a part is in sight: neither it nor a part around it is hidden. */
export function inSight(path: string, hidden: ReadonlySet<string>): boolean {
  if (!hidden.size) return true;
  for (let end = path.length; end > 0; end = path.lastIndexOf(PART_SEPARATOR, end - 1))
    if (hidden.has(path.slice(0, end))) return false;
  return true;
}

/** Whether a block's path leads through a part. */
export const isWithin = (path: string | undefined, part: string) =>
  path === part || !!path?.startsWith(part + PART_SEPARATOR);

/** Leaves out the parts without blocks of their own, such as air. */
export function withBlocks(parts: ScenePart[], paths: Iterable<string>): ScenePart[] {
  const used = new Set<string>();
  for (const path of paths)
    for (let end = path.length; end > 0; end = path.lastIndexOf(PART_SEPARATOR, end - 1)) {
      const outer = path.slice(0, end);
      if (used.has(outer)) break;
      used.add(outer);
    }
  const keep = (list: ScenePart[], parent: string): ScenePart[] =>
    list.flatMap((part) => {
      const path = joinPath(parent, part.key);
      return used.has(path) ? [{ ...part, children: keep(part.children, path) }] : [];
    });
  return keep(parts, "");
}

/** What to hide to see nothing but one part. */
export function allBut(parts: ScenePart[], only: string): Set<string> {
  const hidden = new Set<string>();
  const visit = (list: ScenePart[], parent: string) => {
    for (const part of list) {
      const path = joinPath(parent, part.key);
      if (path === only) continue;
      if (only.startsWith(path + PART_SEPARATOR)) visit(part.children, path);
      else hidden.add(path);
    }
  };
  visit(parts, "");
  return hidden;
}

const icon = (drawing: string) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${drawing}"/></svg>`;
const EYE = icon(
  "M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6",
);
const CLOSED_EYE = icon(
  "M3 10c2 3.500 5.200 5.500 9 5.500s7-2 9-5.500M12 15.500V19M6.500 14l-2 2.800M17.500 14l2 2.800",
);

interface Options {
  tree: HTMLElement;
  showAll: HTMLButtonElement;
  /** Something was shown or hidden. */
  onChange: () => void;
  /** The pointer or the focus is on a part, or on none. */
  onPoint: (path: string | undefined) => void;
}

export function createParts({ tree, showAll, onChange, onPoint }: Options) {
  let parts: ScenePart[] = [];
  let drawn = "";
  let hidden = new Set<string>();
  const open = new Set<string>();
  /** Brings each row up to date with what is hidden and open. */
  let refreshers: Array<() => void> = [];

  function refresh() {
    for (const row of refreshers) row();
    showAll.disabled = !anyHidden();
  }

  // Hidden parts that are gone, because of an edit, may come back.
  const anyHidden = () => {
    const some = (list: ScenePart[], parent: string): boolean =>
      list.some((part) => {
        const path = joinPath(parent, part.key);
        return hidden.has(path) || some(part.children, path);
      });
    return hidden.size > 0 && some(parts, "");
  };

  function change(next: Set<string>) {
    hidden = next;
    refresh();
    onChange();
  }

  function toggle(path: string, alone: boolean) {
    if (alone) {
      const others = allBut(parts, path);
      const already = others.size === hidden.size && [...others].every((p) => hidden.has(p));
      return change(already ? new Set() : others);
    }
    const next = new Set(hidden);
    if (!next.delete(path)) next.add(path);
    change(next);
  }

  function drawList(list: ScenePart[], parent: string): HTMLUListElement {
    const ul = document.createElement("ul");
    const inline = { slice: 0, shape: 0 };
    for (const part of list) {
      const path = joinPath(parent, part.key);
      const name =
        part.label === "slice" || part.label === "shape"
          ? `${part.label} ${++inline[part.label]}`
          : part.label;
      const group = part.children.length > 0;
      const li = document.createElement("li");
      const row = document.createElement("div");
      row.className = "part";

      const eye = document.createElement("button");
      eye.type = "button";
      eye.className = "part-eye";
      eye.addEventListener("click", (event) => toggle(path, event.altKey));

      const label = document.createElement(group ? "button" : "span");
      label.className = "part-name";
      const text = document.createElement("span");
      text.textContent = name;
      text.title = name;
      label.append(text);
      if (part.copies > 1) {
        const copies = document.createElement("small");
        copies.className = "muted";
        copies.textContent = `×${part.copies}`;
        label.append(copies);
      }
      row.append(eye, label);
      li.append(row);

      const inside = group ? drawList(part.children, path) : undefined;
      if (inside) {
        li.append(inside);
        (label as HTMLButtonElement).type = "button";
        label.addEventListener("click", () => {
          if (!open.delete(path)) open.add(path);
          refresh();
        });
      }
      row.addEventListener("pointerenter", () => onPoint(path));
      row.addEventListener("pointerleave", () => onPoint(undefined));
      row.addEventListener("focusin", () => {
        if (row.querySelector(":focus-visible")) onPoint(path);
      });
      row.addEventListener("focusout", () => {
        // A click on another row takes the focus from this one, but the pointer is on that part then.
        if (!tree.querySelector(".part:hover")) onPoint(undefined);
      });

      refreshers.push(() => {
        const shown = !hidden.has(path);
        if (eye.ariaPressed !== String(shown)) {
          eye.ariaPressed = String(shown);
          eye.innerHTML = shown ? EYE : CLOSED_EYE;
        }
        eye.ariaLabel = `Show ${name}`;
        eye.title = `${shown ? "Hide" : "Show"} (Alt+click: only this)`;
        row.classList.toggle("out-of-sight", !inSight(path, hidden));
        if (!inside) return;
        label.ariaExpanded = String(open.has(path));
        inside.hidden = !open.has(path);
      });
      ul.append(li);
    }
    return ul;
  }

  showAll.addEventListener("click", () => change(new Set()));

  return {
    /** Takes the parts of a scene, and the paths of the blocks in it. */
    sync(all: ScenePart[], paths: Iterable<string>) {
      parts = withBlocks(all, paths);
      const next = JSON.stringify(parts);
      if (next !== drawn) {
        drawn = next;
        // With a single part, what it is made of is what there is to choose from.
        if (parts.length === 1) open.add(parts[0]!.key);
        refreshers = [];
        tree.replaceChildren(drawList(parts, ""));
      }
      refresh();
    },
    /** Whether there is anything to choose from. */
    get useful() {
      return parts.length > 1 || (parts[0]?.children.length ?? 0) > 1;
    },
    get anyHidden() {
      return anyHidden();
    },
    shows: (path = "") => inSight(path, hidden),
    /** Starts over, for another schematic. */
    clear() {
      hidden = new Set();
      open.clear();
    },
  };
}
