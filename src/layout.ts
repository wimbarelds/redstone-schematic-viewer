// The Viewer's source panel, which can be resized and hidden, and the maximized view of the scene.

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const SIZES = {
  // Beside the scene, or docked below it on narrow screens.
  side: { variable: "--panel-width", key: "panel-width", smallest: 280 },
  bottom: { variable: "--panel-height", key: "panel-height", smallest: 120 },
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

/**
 * `onChange` runs when the source panel or the maximized view comes or goes. `escapeTaken` tells
 * whether Escape has something else to do than to leave the maximized view.
 */
export function createLayout(onChange: () => void, escapeTaken: () => boolean): Layout {
  const { body, documentElement: root } = document;
  const panel = $("viewer-left");
  const divider = $("divider");
  const collapse = $("collapse");
  const maximize = $("maximize");
  const narrow = window.matchMedia("(max-width: 800px)");

  const dock = () => (narrow.matches ? SIZES.bottom : SIZES.side);
  const panelSize = () => (narrow.matches ? panel.offsetHeight : panel.offsetWidth);

  for (const { variable, key } of Object.values(SIZES)) {
    const saved = Number(localStorage.getItem(key));
    if (saved > 0) root.style.setProperty(variable, `${saved}px`);
  }
  body.classList.toggle("panel-collapsed", localStorage.getItem(COLLAPSED_KEY) === "1");

  function describeDivider() {
    divider.ariaOrientation = narrow.matches ? "horizontal" : "vertical";
    const main = panel.parentElement!;
    const room = narrow.matches ? main.clientHeight : main.clientWidth;
    if (room) divider.ariaValueNow = String(Math.round((panelSize() / room) * 100));
  }

  function resize(size: number) {
    const { variable, smallest } = dock();
    root.style.setProperty(variable, `${Math.max(smallest, Math.round(size))}px`);
    // The style sheet leaves room for the scene, so the panel may end up smaller than asked for.
    root.style.setProperty(variable, `${panelSize()}px`);
    describeDivider();
  }
  const save = () => localStorage.setItem(dock().key, String(panelSize()));

  let drag: { from: number; size: number } | null = null;
  const along = (event: PointerEvent) => (narrow.matches ? -event.clientY : event.clientX);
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
    root.style.removeProperty(dock().variable);
    localStorage.removeItem(dock().key);
    describeDivider();
  });
  divider.addEventListener("keydown", (event) => {
    const [grow, shrink] = narrow.matches ? ["ArrowUp", "ArrowDown"] : ["ArrowRight", "ArrowLeft"];
    if (event.key !== grow && event.key !== shrink) return;
    event.preventDefault();
    resize(panelSize() + (event.key === grow ? KEY_STEP : -KEY_STEP));
    save();
  });

  function refresh() {
    const collapsed = body.classList.contains("panel-collapsed");
    collapse.textContent = collapsed ? "Show source" : "Hide source";
    collapse.ariaExpanded = String(!collapsed);
    const maximized = body.classList.contains("maximized");
    maximize.textContent = maximized ? "Restore" : "Maximize";
    maximize.title = maximized ? "Back to the normal layout (Escape)" : "Fill the window";
    describeDivider();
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
  narrow.addEventListener("change", describeDivider);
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
