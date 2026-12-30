// The tree of the parts that a build is made of, to show, hide and lock them like layers in an image editor.
import { setTip } from "../ui/tips";
import type { Span } from "../language/ast";
import {
  PART_SEPARATOR,
  type ComposedScene,
  type PlacedCell,
  type ScenePart,
} from "../language/compose";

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

/** Which parts were locked or unlocked in the list. The rest is as the schematic has it. */
export type Locks = ReadonlyMap<string, boolean>;
type InPart = Pick<PlacedCell, "part"> & { cell: Pick<PlacedCell["cell"], "locked"> };

/** Whether the pointer goes through a block. What is chosen for the smallest part around it counts. */
export function isLocked({ part = "", cell }: InPart, locks: Locks): boolean {
  if (locks.size)
    for (let end = part.length; end > 0; end = part.lastIndexOf(PART_SEPARATOR, end - 1)) {
      const chosen = locks.get(part.slice(0, end));
      if (chosen !== undefined) return chosen;
    }
  return cell.locked === true;
}

export type Lock = "locked" | "unlocked" | "mixed";

/** How much of each part is locked, for those that have blocks. */
export function lockStates(blocks: Iterable<InPart>, locks: Locks): Map<string, Lock> {
  const all = new Map<string, Lock>();
  for (const block of blocks) {
    const { part = "" } = block;
    const now = isLocked(block, locks) ? "locked" : "unlocked";
    for (let end = part.length; end > 0; end = part.lastIndexOf(PART_SEPARATOR, end - 1)) {
      const path = part.slice(0, end);
      const had = all.get(path) ?? now;
      all.set(path, had === now ? now : "mixed");
    }
  }
  return all;
}

/** What is chosen after all of one part is locked or unlocked. */
export function setLocked(
  blocks: Iterable<InPart>,
  locks: Locks,
  path: string,
  locked: boolean,
): Map<string, boolean> {
  const next = new Map([...locks].filter(([other]) => !isWithin(other, path)));
  // Without a choice, it goes along with the schematic again.
  const now = lockStates(blocks, next).get(path);
  return now === (locked ? "locked" : "unlocked") ? next : next.set(path, locked);
}

/** One block for each part, and for each way that the schematic locks blocks in it: the rest are like those. */
function samples(cells: PlacedCell[]): InPart[] {
  const found = new Map<string, InPart>();
  for (const { part, cell } of cells)
    if (cell.id !== "air") found.set(`${cell.locked === true} ${part}`, { part, cell });
  return [...found.values()];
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

const PADLOCK = "M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0";
const LOCKED = icon(`${PADLOCK}v3`);
const UNLOCKED = icon("M6 11h12v9H6zM8.500 11V7a3.500 3.500 0 0 1 6.800-1.200");

/** What is hidden or locked and which rows are unfolded, which each schematic that is open has for itself. */
export interface PartsState {
  hidden: Set<string>;
  locks: Map<string, boolean>;
  open: Set<string>;
}

/** The state of an eye, as a button. */
export function drawEye(eye: HTMLButtonElement, name: string, sight: Sight) {
  const pressed = sight === "mixed" ? sight : String(sight === "shown");
  if (eye.ariaPressed !== pressed) {
    eye.ariaPressed = pressed;
    eye.innerHTML = { shown: EYE, hidden: CLOSED_EYE, mixed: HALF_EYE }[sight];
  }
  eye.ariaLabel = `Show ${name}`;
  const click = { shown: "Hide", hidden: "Show", mixed: "Show all of it" }[sight];
  setTip(eye, click, { more: "Alt + click to see only this" });
}

/** The state of a lock, as a button. */
export function drawLock(button: HTMLButtonElement, name: string, lock: Lock) {
  const pressed = lock === "mixed" ? lock : String(lock === "locked");
  if (button.ariaPressed !== pressed) {
    button.ariaPressed = pressed;
    button.innerHTML = lock === "unlocked" ? UNLOCKED : LOCKED;
  }
  button.ariaLabel = `Lock ${name}`;
  const click = { locked: "Unlock", unlocked: "Lock", mixed: "Lock all of it" }[lock];
  setTip(button, click, { more: "The pointer goes through what is locked" });
}

/** What only Build needs of a part, or what changes with every edit above it, makes no other list. */
const NOT_DRAWN = new Set(["item", "defines", "layers", "from"]);

interface Options {
  tree: HTMLElement;
  showAll: HTMLButtonElement;
  hideAll: HTMLButtonElement;
  /** Something was shown or hidden. */
  onChange: () => void;
  /** Something was locked or unlocked. */
  onLock: () => void;
  /** The pointer or the focus is on a part, or on none. */
  onPoint: (path: string | undefined) => void;
  /** Goes to where a part is written. */
  onOpen: (source: Span) => void;
}

export function createParts({
  tree,
  showAll,
  hideAll,
  onChange,
  onLock,
  onPoint,
  onOpen,
}: Options) {
  let parts: ScenePart[] = [];
  /** Also those that do nothing, which are not in the list. */
  let allParts: ScenePart[] = [];
  let drawn = "";
  let hidden = new Set<string>();
  let open = new Set<string>();
  let sight = new Map<string, Sight>();
  let locks = new Map<string, boolean>();
  let locked = new Map<string, Lock>();
  let blocks: InPart[] = [];
  /** Brings each row up to date with what is hidden and open. */
  let refreshers: Array<() => void> = [];
  /** Where each part is written, which changes with every edit above it. */
  let sources = new Map<string, Span>();

  function refresh() {
    sight = sights(parts, hidden);
    locked = lockStates(blocks, locks);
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

  function lock(path: string, next = locked.get(path) !== "locked") {
    locks = setLocked(blocks, locks, path, next);
    refresh();
    onLock();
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

      const padlock = document.createElement("button");
      padlock.type = "button";
      padlock.className = "part-lock";
      padlock.addEventListener("click", () => lock(path));

      const label = document.createElement(group ? "button" : "span");
      label.className = "part-name";
      const text = document.createElement("span");
      text.textContent = name;
      setTip(text, name);
      label.append(text);
      if (part.copies > 1) {
        const copies = document.createElement("small");
        copies.className = "muted";
        copies.textContent = `×${part.copies}`;
        label.append(copies);
      }
      row.append(label);
      if (part.source) {
        const open = document.createElement("button");
        open.type = "button";
        open.className = "part-source";
        setTip(open, "Show in editor");
        open.ariaLabel = `Show ${name} in editor`;
        open.innerHTML = CODE;
        open.addEventListener("click", () => onOpen(sources.get(path)!));
        row.append(open);
      }
      row.append(eye, padlock);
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
        drawEye(eye, name, now);
        const lock = locked.get(path);
        // Air has nothing to point at.
        padlock.classList.toggle("nothing", !lock);
        if (lock) drawLock(padlock, name, lock);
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
      blocks = samples([...scene.cells, ...[...scene.covered.values()].flat()]);
      const next = JSON.stringify(parts, (key, value) =>
        key === "source" ? true : NOT_DRAWN.has(key) ? undefined : value,
      );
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
    /** How much of a part is in sight, or nothing for one that does nothing. */
    sightOf: (path: string) => sight.get(path),
    toggle,
    lockOf: (path: string) => locked.get(path),
    isLocked: (block: InPart) => isLocked(block, locks),
    /** Locks or unlocks a part, which is only for as long as the schematic is open. */
    lock,
    /** Lets what was chosen for a part go, now that the text says whether it is `locked`. */
    asWritten(path: string, locked: boolean) {
      const isAround = [...locks.keys()].some((other) => other !== path && isWithin(path, other));
      if (isAround) return lock(path, locked);
      locks = new Map([...locks].filter(([other]) => !isWithin(other, path)));
      refresh();
      onLock();
    },
    showAll: () => change(new Set()),
    state: (): PartsState => ({ hidden, locks, open }),
    /** Goes on with the state of another schematic, which has to be put on show next. */
    use(state: PartsState) {
      ({ hidden, locks, open } = state);
      drawn = "";
    },
  };
}
export type Parts = ReturnType<typeof createParts>;
