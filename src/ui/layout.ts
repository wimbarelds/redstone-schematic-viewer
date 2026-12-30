// The panels around the scene, which can be resized, and the maximized view of the scene.

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

interface Dock {
  /** The style sheet's variable for the size, and where it is saved. */
  variable: string;
  key: string;
  smallest: number;
  /** Below the scene, rather than beside it. */
  below: boolean;
}
const SIDE_BESIDE: Dock = {
  variable: "--panel-width",
  key: "panel-width",
  smallest: 280,
  below: false,
};
// On narrow screens.
const SIDE_BELOW: Dock = {
  variable: "--panel-height",
  key: "panel-height",
  smallest: 120,
  below: true,
};
const DETAILS: Dock = {
  variable: "--details-height",
  key: "details-height",
  smallest: 48,
  below: true,
};
/** What a slice is edited with, under the tree of parts. */
const BLOCKS: Dock = {
  variable: "--blocks-height",
  key: "blocks-height",
  smallest: 290,
  below: true,
};
/** What can be set about the selected cells, under the blocks. */
const CELLS: Dock = {
  variable: "--cells-height",
  key: "cells-height",
  smallest: 80,
  below: true,
};
const COLLAPSED_KEY = "panel-collapsed";
const KEY_STEP = 24;

import { setTip } from "./tips";

export interface Layout {
  /** Whether the side panel is on screen, for as long as a schematic is. */
  readonly sideShown: boolean;
  showSide(): void;
  /** Leaves the maximized view. */
  restore(): void;
}

/** Lets a divider resize a panel, and returns a function to call when the layout has changed. */
function setUpDivider(divider: HTMLElement, panel: HTMLElement, dock: () => Dock) {
  const { style } = document.documentElement;
  const panelSize = () => (dock().below ? panel.offsetHeight : panel.offsetWidth);

  // public/first-paint.js has done this already, unless it did not load.
  function putBack() {
    const { variable, key } = dock();
    const saved = Number(localStorage.getItem(key));
    if (saved > 0 && !style.getPropertyValue(variable)) style.setProperty(variable, `${saved}px`);
  }

  function describe() {
    putBack();
    const { below } = dock();
    divider.ariaOrientation = below ? "horizontal" : "vertical";
    const around = panel.parentElement!;
    const room = below ? around.clientHeight : around.clientWidth;
    if (room) divider.ariaValueNow = String(Math.round((panelSize() / room) * 100));
  }

  function resize(size: number) {
    const { variable, smallest } = dock();
    style.setProperty(variable, `${Math.max(smallest, Math.round(size))}px`);
    // The style sheet leaves room for the scene, so the panel may end up smaller than asked for.
    style.setProperty(variable, `${panelSize()}px`);
    describe();
  }
  const save = () => localStorage.setItem(dock().key, String(panelSize()));

  let drag: { from: number; size: number } | null = null;
  const along = (event: PointerEvent) => (dock().below ? -event.clientY : event.clientX);
  divider.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    divider.setPointerCapture(event.pointerId);
    drag = { from: along(event), size: panelSize() };
  });
  divider.addEventListener("pointermove", (event) => {
    if (drag) resize(drag.size + along(event) - drag.from);
  });
  const drop = () => {
    if (drag) save();
    drag = null;
  };
  divider.addEventListener("pointerup", drop);
  divider.addEventListener("pointercancel", drop);
  divider.addEventListener("dblclick", () => {
    style.removeProperty(dock().variable);
    localStorage.removeItem(dock().key);
    describe();
  });
  divider.addEventListener("keydown", (event) => {
    const [grow, shrink] = dock().below ? ["ArrowUp", "ArrowDown"] : ["ArrowRight", "ArrowLeft"];
    if (event.key !== grow && event.key !== shrink) return;
    event.preventDefault();
    resize(panelSize() + (event.key === grow ? KEY_STEP : -KEY_STEP));
    save();
  });
  return describe;
}

/**
 * `onChange` runs when the side panel or the maximized view comes or goes. `escapeTaken` tells
 * whether Escape has something else to do than to leave the maximized view.
 */
export function createLayout(onChange: () => void, escapeTaken: () => boolean): Layout {
  const { body } = document;
  const collapse = $("collapse");
  const maximize = $("maximize");
  const narrow = window.matchMedia("(max-width: 800px)");

  const describeSide = setUpDivider($("divider"), $("side-panel"), () =>
    narrow.matches ? SIDE_BELOW : SIDE_BESIDE,
  );
  const describeBlocks = setUpDivider($("blocks-divider"), $("slice-tools"), () => BLOCKS);
  const describeCells = setUpDivider($("cell-divider"), $("cell-details"), () => CELLS);
  const describeDetails = setUpDivider($("details-divider"), $("details"), () => DETAILS);
  const describeDividers = () => {
    describeSide();
    describeBlocks();
    describeCells();
    describeDetails();
  };

  function refresh() {
    const collapsed = body.classList.contains("panel-collapsed");
    collapse.ariaLabel = collapsed ? "Show the side panel" : "Hide the side panel";
    setTip(collapse, collapse.ariaLabel);
    collapse.ariaExpanded = String(!collapsed);
    const maximized = body.classList.contains("maximized");
    maximize.ariaPressed = String(maximized);
    maximize.ariaLabel = maximized ? "Back to the normal layout" : "Fill the window";
    setTip(maximize, maximize.ariaLabel, { keys: maximized ? "Escape" : undefined });
    describeDividers();
  }

  function setCollapsed(collapsed: boolean) {
    body.classList.toggle("panel-collapsed", collapsed);
    localStorage.setItem(COLLAPSED_KEY, collapsed ? "1" : "0");
    refresh();
    onChange();
  }

  function setMaximized(maximized: boolean) {
    body.classList.toggle("maximized", maximized);
    refresh();
    onChange();
  }

  collapse.addEventListener("click", () =>
    setCollapsed(!body.classList.contains("panel-collapsed")),
  );
  maximize.addEventListener("click", () => setMaximized(!body.classList.contains("maximized")));
  window.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !body.classList.contains("maximized")) return;
    if (event.defaultPrevented || escapeTaken() || document.querySelector("dialog[open]")) return;
    setMaximized(false);
  });
  narrow.addEventListener("change", describeDividers);
  body.classList.toggle("panel-collapsed", localStorage.getItem(COLLAPSED_KEY) === "1");
  refresh();

  return {
    get sideShown() {
      return !body.classList.contains("panel-collapsed") && !body.classList.contains("maximized");
    },
    restore() {
      if (body.classList.contains("maximized")) setMaximized(false);
    },
    showSide() {
      if (body.classList.contains("maximized")) setMaximized(false);
      if (body.classList.contains("panel-collapsed")) setCollapsed(false);
    },
  };
}
