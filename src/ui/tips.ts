// What a button or another control does, next to it when the pointer or the keyboard is there. It is in "data-tip", with
// the keys for the same in "data-keys" and what else there is to know in "data-more".
import { escape } from "./elements";
import type { Box } from "./tooltip";

export interface TipExtra {
  /** Keys that do the same, such as "Ctrl+Z". */
  keys?: string;
  more?: string;
}

const attributesOf = (text: string, { keys, more }: TipExtra) => ({
  "data-tip": text || null,
  "data-keys": keys ?? null,
  "data-more": more ?? null,
});

/** The attributes for `make`. */
export const tip = (text: string, extra: TipExtra = {}) => attributesOf(text, extra);

/** The attributes for an element that is written as HTML. */
export const tipHtml = (text: string, extra: TipExtra = {}) =>
  Object.entries(attributesOf(text, extra))
    .flatMap(([name, value]) => (value === null ? [] : [`${name}="${escape(value)}"`]))
    .join(" ");

export function setTip(node: HTMLElement, text: string, extra: TipExtra = {}) {
  for (const [name, value] of Object.entries(attributesOf(text, extra)))
    if (value === null) node.removeAttribute(name);
    else node.setAttribute(name, value);
  describe(node);
}

/** Lets a screen reader say what is in the tip and not in the name already. */
export function describe(node: HTMLElement) {
  const { tip: text = "", keys, more } = node.dataset;
  const name = node.ariaLabel ?? node.textContent.trim();
  const parts = [text !== name && text, more, keys].filter(Boolean);
  if (parts.length) node.setAttribute("aria-description", parts.join(". "));
  else node.removeAttribute("aria-description");
}

interface Size {
  width: number;
  height: number;
}
export type Side = "above" | "below" | "left" | "right";

const GAP = 7;
/** From this size on, it goes by where the pointer is along a control, and not by the middle of it. */
const LONG = 160;

/** Where a tip of this size goes: at the side that was asked for, or else the first one with room. */
export function placeTip(
  control: Box,
  { width, height }: Size,
  view: Size,
  at?: { x: number; y: number },
  side: Side = "above",
) {
  const isLong = control.right - control.left > LONG;
  const isTall = control.bottom - control.top > LONG;
  const x = isLong && at ? at.x : (control.left + control.right) / 2;
  const y = isTall && at ? at.y : (control.top + control.bottom) / 2;
  const within = (value: number, max: number) => Math.max(GAP, Math.min(value, max - GAP));
  const across = within(x - width / 2, view.width - width);
  const along = within(y - height / 2, view.height - height);
  const places = {
    above: { left: across, top: control.top - GAP - height },
    below: { left: across, top: control.bottom + GAP },
    left: { left: control.left - GAP - width, top: along },
    right: { left: control.right + GAP, top: along },
  };
  const order: Side[] = isTall ? ["right", "left"] : [side, "above", "below", "right", "left"];
  const fits = ({ left, top }: { left: number; top: number }) =>
    left >= 0 && top >= 0 && left + width <= view.width && top + height <= view.height;
  return order.map((name) => places[name]).find(fits) ?? places.below;
}

/** How long the pointer waits on a control before its tip shows, in ms. */
const DELAY = 400;
/** For this long after one, the next shows at once. */
const SOON = 300;

/** Shows the tips of all controls on the page, also of those that come later. */
export function showTips() {
  const node = document.createElement("div");
  node.id = "tip";
  node.popover = "manual";
  node.setAttribute("aria-hidden", "true");
  document.body.append(node);
  for (const one of document.querySelectorAll<HTMLElement>("[data-tip]")) describe(one);

  let owner: HTMLElement | undefined;
  let timer = 0;
  let hiddenAt = -Infinity;
  let pointer: { x: number; y: number } | undefined;

  const isShown = () => node.matches(":popover-open");
  function hide() {
    clearTimeout(timer);
    if (!isShown()) return;
    node.hidePopover();
    hiddenAt = performance.now();
  }

  /** Whether it says no more than can be read on the control already. */
  function isKnown(control: HTMLElement) {
    const { tip: text, keys, more } = control.dataset;
    if (keys || more || control.innerText.trim() !== text) return false;
    return ![control, ...control.querySelectorAll("*")].some(
      (one) =>
        one.scrollWidth > one.clientWidth + 1 && getComputedStyle(one).overflowX !== "visible",
    );
  }

  function show() {
    if (!owner?.isConnected || !owner.dataset.tip) return;
    const popup = (owner as HTMLButtonElement).popoverTargetElement;
    if (popup?.matches(":popover-open") || isKnown(owner)) return;
    const { tip: text, keys, more } = owner.dataset;
    const buttons = keys?.split(/(?<=.)\+/).map((key) => `<kbd>${escape(key)}</kbd>`);
    node.innerHTML =
      `<div>${escape(text!)}${buttons ? `<span class="keys">${buttons.join("")}</span>` : ""}</div>` +
      (more ? `<div class="muted">${escape(more)}</div>` : "");
    if (!isShown()) node.showPopover();
    const { clientWidth, clientHeight } = document.documentElement;
    const { left, top } = placeTip(
      owner.getBoundingClientRect(),
      { width: node.offsetWidth, height: node.offsetHeight },
      { width: clientWidth, height: clientHeight },
      pointer,
      owner.closest<HTMLElement>("[data-tip-side]")?.dataset.tipSide as Side | undefined,
    );
    node.style.left = `${left}px`;
    node.style.top = `${top}px`;
  }

  function goTo(next: HTMLElement | undefined) {
    if (next === owner) return;
    hide();
    owner = next;
    if (!owner) return;
    const isSoon = performance.now() - hiddenAt < SOON || owner.closest("[data-tip-now]");
    timer = window.setTimeout(show, isSoon ? 0 : DELAY);
  }
  const controlAt = (target: EventTarget | null) =>
    (target instanceof Element && target.closest<HTMLElement>("[data-tip]")) || undefined;

  document.addEventListener("pointerover", (event) => {
    if (event.pointerType === "touch") return;
    pointer = { x: event.clientX, y: event.clientY };
    goTo(controlAt(event.target));
  });
  document.addEventListener("pointermove", (event) => {
    if (owner) pointer = { x: event.clientX, y: event.clientY };
    if (owner && !owner.isConnected) goTo(controlAt(event.target));
  });
  document.documentElement.addEventListener("pointerleave", () => goTo(undefined));
  // Once it is used there is nothing more to tell, until the pointer comes back.
  document.addEventListener("pointerdown", hide, true);
  document.addEventListener("keydown", hide, true);
  window.addEventListener("scroll", hide, { capture: true, passive: true });
  window.addEventListener("blur", hide);
  document.addEventListener("focusin", ({ target }) => {
    if (!(target instanceof Element) || !target.matches(":focus-visible")) return;
    pointer = undefined;
    goTo(controlAt(target));
  });
  document.addEventListener("focusout", ({ target }) => {
    if (controlAt(target) === owner && !owner?.matches(":hover")) goTo(undefined);
  });
}
