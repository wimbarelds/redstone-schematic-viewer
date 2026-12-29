// The tree of the parts that a build is made of, to show and hide them like layers in an image editor.
import type { Span } from "../language/ast";
import { PART_SEPARATOR, type ComposedScene, type ScenePart } from "../language/compose";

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

/** The blocks of a scene, with those that hidden parts were covering instead of the blocks of these parts. */
export function uncover(
  { cells, covered }: Pick<ComposedScene, "cells" | "covered">,
  shows: (part?: string) => boolean,
) {
  const places = new Map(cells.map((cell) => [cell.pos.join(), cell]));
  for (const [key, list] of covered) {
    const top = places.get(key);
    if (top && shows(top.part)) continue;
    const next = list.findLast(({ part }) => shows(part));
    if (next && next.cell.id !== "air") places.set(key, next);
  }
  return [...places.values()];
}

/**
 * The paths of the parts that do something: those that place blocks, and air that clears them. Hiding that air
 * brings back what was there.
 */
export const pathsOf = ({ cells, covered }: Pick<ComposedScene, "cells" | "covered">) =>
  new Set([...cells, ...[...covered.values()].flat()].map(({ part }) => part ?? ""));

/** Leaves out the parts that do nothing, by the paths of those that do. */
export function atWork(parts: ScenePart[], paths: Iterable<string>): ScenePart[] {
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

/** Where each part is written, by its path. */
export function sourcesOf(parts: ScenePart[], parent = ""): Map<string, Span> {
  return new Map(
    parts.flatMap((part) => {
      const path = joinPath(parent, part.key);
      const inside = sourcesOf(part.children, path);
      return part.source ? [[path, part.source] as const, ...inside] : [...inside];
    }),
  );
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

export type Sight = "shown" | "hidden" | "mixed";

/** How much of each part is in sight. One with parts of its own goes by those. */
export function sights(parts: ScenePart[], hidden: ReadonlySet<string>): Map<string, Sight> {
  const all = new Map<string, Sight>();
  const visit = (list: ScenePart[], parent: string): Sight | undefined => {
    const found = new Set(
      list.map((part) => {
        const path = joinPath(parent, part.key);
        const inside = visit(part.children, path);
        const sight = inside ?? (inSight(path, hidden) ? "shown" : "hidden");
        all.set(path, sight);
        return sight;
      }),
    );
    return found.size > 1 ? "mixed" : [...found][0];
  };
  visit(parts, "");
  return all;
}

/**
 * Says the same in as few paths as possible. Parts that do nothing, which are not in `parts`, go along with those
 * around them.
 */
export function tidy(parts: ScenePart[], hidden: ReadonlySet<string>): Set<string> {
  const next = new Set(hidden);
  for (const [path, sight] of sights(parts, hidden)) {
    if (sight === "mixed") continue;
    for (const other of next) if (isWithin(other, path)) next.delete(other);
    if (sight === "hidden" && inSight(path, next)) next.add(path);
  }
  return next;
}

/** What is hidden after all of one part is shown or hidden. `all` has the parts that do nothing too. */
export function setShown(
  all: ScenePart[],
  hidden: ReadonlySet<string>,
  path: string,
  shown: boolean,
): Set<string> {
  const next = new Set([...hidden].filter((other) => !isWithin(other, path)));
  if (!shown) return next.add(path);
  // What else is in a hidden part around it stays hidden.
  const around = [...next].filter((other) => isWithin(path, other));
  for (const other of allBut(all, path))
    if (around.some((outer) => isWithin(other, outer))) next.add(other);
  for (const outer of around) next.delete(outer);
  return next;
}

const icon = (drawing: string) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${drawing}"/></svg>`;
const EYE = icon(
  "M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6",
);
const HALF_EYE = icon(
  "M2.500 11.500h19S18 18.500 12 18.500 2.500 11.500 2.500 11.500zM9 11.500a3 3 0 0 0 6 0",
);
const CODE = icon("M8.500 7l-5 5 5 5M15.500 7l5 5-5 5");
const CLOSED_EYE = icon(
  "M3 10c2 3.500 5.200 5.500 9 5.500s7-2 9-5.500M12 15.500V19M6.500 14l-2 2.800M17.500 14l2 2.800",
);

interface Options {
  tree: HTMLElement;
  showAll: HTMLButtonElement;
  hideAll: HTMLButtonElement;
  /** Something was shown or hidden. */
  onChange: () => void;
  /** The pointer or the focus is on a part, or on none. */
  onPoint: (path: string | undefined) => void;
  /** Goes to where a part is written. */
  onOpen: (source: Span) => void;
}

export function createParts({ tree, showAll, hideAll, onChange, onPoint, onOpen }: Options) {
  let parts: ScenePart[] = [];
  /** Also those that do nothing, which are not in the list. */
  let allParts: ScenePart[] = [];
  let drawn = "";
  let hidden = new Set<string>();
  const open = new Set<string>();
  let sight = new Map<string, Sight>();
  /** Brings each row up to date with what is hidden and open. */
  let refreshers: Array<() => void> = [];
  /** Where each part is written, which changes with every edit above it. */
  let sources = new Map<string, Span>();

  function refresh() {
    sight = sights(parts, hidden);
    for (const row of refreshers) row();
    showAll.disabled = !anyHidden();
    hideAll.disabled = parts.every(({ key }) => sight.get(key) === "hidden");
  }

  // Hidden parts that are gone, because of an edit, may come back.
  const anyHidden = () => [...sight.values()].some((one) => one !== "shown");

  function change(next: Set<string>) {
    hidden = tidy(parts, next);
    refresh();
    if (!anyHidden()) hidden = new Set();
    onChange();
  }

  function toggle(path: string, alone: boolean) {
    if (alone) {
      const others = tidy(parts, allBut(allParts, path));
      const already = others.size === hidden.size && [...others].every((p) => hidden.has(p));
      return change(already ? new Set() : others);
    }
    change(setShown(allParts, hidden, path, sight.get(path) !== "shown"));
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
      if (part.source) {
        const open = document.createElement("button");
        open.type = "button";
        open.className = "part-source";
        open.title = "Show in editor";
        open.ariaLabel = `Show ${name} in editor`;
        open.innerHTML = CODE;
        open.addEventListener("click", () => onOpen(sources.get(path)!));
        row.append(open);
      }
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
        const now = sight.get(path)!;
        const pressed = now === "mixed" ? now : String(now === "shown");
        if (eye.ariaPressed !== pressed) {
          eye.ariaPressed = pressed;
          eye.innerHTML = { shown: EYE, hidden: CLOSED_EYE, mixed: HALF_EYE }[now];
        }
        eye.ariaLabel = `Show ${name}`;
        const click = { shown: "Hide", hidden: "Show", mixed: "Show all of it" }[now];
        eye.title = `${click} (Alt+click: only this)`;
        row.classList.toggle("out-of-sight", now === "hidden");
        if (!inside) return;
        label.ariaExpanded = String(open.has(path));
        inside.hidden = !open.has(path);
      });
      ul.append(li);
    }
    return ul;
  }

  showAll.addEventListener("click", () => change(new Set()));
  hideAll.addEventListener("click", () => change(new Set(allParts.map(({ key }) => key))));

  return {
    /** Takes the parts of a scene. */
    sync(scene: Pick<ComposedScene, "parts" | "cells" | "covered">) {
      allParts = scene.parts;
      parts = atWork(allParts, pathsOf(scene));
      sources = sourcesOf(parts);
      const next = JSON.stringify(parts, (key, value) => (key === "source" ? true : value));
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
