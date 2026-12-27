// The Viewer's panels around the scene, which can be resized, and the maximized view of the scene.

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

interface Dock {
  /** The style sheet's variable for the size, and where it is saved. */
  variable: string;
  key: string;
  smallest: number;
  /** Below the scene, rather than beside it. */
  below: boolean;
}
const SOURCE_BESIDE: Dock = {
  variable: "--panel-width",
  key: "panel-width",
  smallest: 280,
  below: false,
};
// On narrow screens.
const SOURCE_BELOW: Dock = {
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
const COLLAPSED_KEY = "panel-collapsed";
const KEY_STEP = 24;

export interface Layout {
  /** Whether the source panel is on screen, for as long as the Viewer is open. */
  readonly sourceShown: boolean;
  showSource(): void;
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
 * `onChange` runs when the source panel or the maximized view comes or goes. `escapeTaken` tells
 * whether Escape has something else to do than to leave the maximized view.
 */
export function createLayout(onChange: () => void, escapeTaken: () => boolean): Layout {
  const { body } = document;
  const collapse = $("collapse");
  const maximize = $("maximize");
  const narrow = window.matchMedia("(max-width: 800px)");

  const describeSource = setUpDivider($("divider"), $("viewer-left"), () =>
    narrow.matches ? SOURCE_BELOW : SOURCE_BESIDE,
  );
  const describeDetails = setUpDivider($("details-divider"), $("details"), () => DETAILS);
  const describeDividers = () => {
    describeSource();
    describeDetails();
  };

  function refresh() {
    const collapsed = body.classList.contains("panel-collapsed");
    collapse.title = collapse.ariaLabel = collapsed ? "Show source" : "Hide source";
    collapse.ariaExpanded = String(!collapsed);
    const maximized = body.classList.contains("maximized");
    maximize.ariaPressed = String(maximized);
    maximize.title = maximize.ariaLabel = maximized
      ? "Back to the normal layout (Escape)"
      : "Fill the window";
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
    get sourceShown() {
      return !body.classList.contains("panel-collapsed") && !body.classList.contains("maximized");
    },
    restore() {
      if (body.classList.contains("maximized")) setMaximized(false);
    },
    showSource() {
      if (body.classList.contains("maximized")) setMaximized(false);
      if (body.classList.contains("panel-collapsed")) setCollapsed(false);
    },
  };
}
