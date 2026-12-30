// The bar at the bottom of the scene: where to look from, which layers to show and how far to pull it apart.
import { setTip } from "../ui/tips";
import type { LayerMode } from "../workspace";
import type { Side } from "./viewer";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** What the 2D button goes through, and back to 3D after the last. */
const SIDES: Array<[side: Side, label: string]> = [
  ["front", "Front"],
  ["right", "Right"],
  ["back", "Back"],
  ["left", "Left"],
  ["top", "Top"],
];

export interface ViewState {
  side: Side | null;
  flying: boolean;
  /** Whether there is a part to look inside. */
  canEnter: boolean;
  layerMode: LayerMode;
  layer: number;
  /** How many layers there are. */
  layers: number;
  /** From 0 to 100. */
  explode: number;
  comesApart: boolean;
}

interface Options {
  onFocus: () => void;
  onEnter: () => void;
  onReset: () => void;
  onSide: (side: Side | null) => void;
  onFly: () => void;
  onPins: (show: boolean) => void;
  onLayers: (mode: LayerMode, layer: number) => void;
  onExplode: (amount: number) => void;
}

const PINS_KEY = "show-notes";

export function createToolbar(cb: Options) {
  const bar = $("stage-tools");
  const layerInput = $<HTMLInputElement>("layer");
  const layerText = $("layer-text");
  const layerButton = $("layer-mode");
  const menu = $("layer-modes");
  const choices = [...menu.querySelectorAll<HTMLButtonElement>("[data-layers]")];
  const explode = $<HTMLInputElement>("explode");
  const pins = $<HTMLButtonElement>("pins");
  const focus = $<HTMLButtonElement>("focus");
  const side = $("side");
  let state: ViewState | undefined;

  // Tab stops once at the buttons, and from there the arrow keys go through them. The sliders need those keys, so
  // Tab stops at each of them too.
  const buttons = [...bar.querySelectorAll<HTMLButtonElement>("button")];
  const stopAt = (one: EventTarget | null) => {
    if (!buttons.includes(one as HTMLButtonElement)) return;
    for (const button of buttons) button.tabIndex = button === one ? 0 : -1;
  };
  stopAt(focus);
  bar.addEventListener("focusin", (event) => stopAt(event.target));
  bar.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    const all = buttons.filter((button) => button.offsetParent);
    const at = all.indexOf(event.target as HTMLButtonElement);
    if (at < 0) return;
    const to = {
      ArrowLeft: at - 1,
      ArrowRight: (at + 1) % all.length,
      Home: 0,
      End: -1,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    all.at(to)!.focus();
  });

  focus.addEventListener("click", cb.onFocus);
  focus.addEventListener("dblclick", () => {
    if (state?.canEnter) cb.onEnter();
  });
  $("angle").addEventListener("click", cb.onReset);
  side.addEventListener("click", () => {
    const at = SIDES.findIndex(([name]) => name === state?.side);
    cb.onSide(SIDES[at + 1]?.[0] ?? null);
  });
  // Keeps the focus on the scene, which flying needs, so that this button can stop it too.
  $("fly").addEventListener("mousedown", (event) => event.preventDefault());
  $("fly").addEventListener("click", cb.onFly);

  const showPins = (show: boolean) => {
    pins.ariaPressed = String(show);
  };
  showPins(localStorage.getItem(PINS_KEY) !== "0");
  pins.addEventListener("click", () => {
    const show = pins.ariaPressed !== "true";
    localStorage.setItem(PINS_KEY, show ? "1" : "0");
    showPins(show);
    cb.onPins(show);
  });

  layerInput.addEventListener("input", () => {
    if (!state) return;
    // Moving it is to see less than all of it, so that is a way to start.
    const mode = state.layerMode === "all" ? "below" : state.layerMode;
    cb.onLayers(mode, layerInput.valueAsNumber);
  });
  menu.addEventListener("click", (event) => {
    const choice = (event.target as HTMLElement).closest<HTMLElement>("[data-layers]");
    if (!choice || !state) return;
    menu.hidePopover();
    layerButton.focus();
    cb.onLayers(choice.dataset.layers as LayerMode, state.layer);
  });
  menu.addEventListener("toggle", (event) => {
    const isOpen = (event as ToggleEvent).newState === "open";
    layerButton.ariaExpanded = String(isOpen);
    if (!isOpen) return;
    const { left, top } = layerButton.getBoundingClientRect();
    const room = window.innerWidth - menu.offsetWidth - 8;
    menu.style.left = `${Math.max(8, Math.min(left, room))}px`;
    menu.style.top = `${Math.max(8, top - menu.offsetHeight - 8)}px`;
    choices.find(({ ariaChecked }) => ariaChecked === "true")?.focus();
  });
  menu.addEventListener("keydown", (event) => {
    const at = choices.indexOf(event.target as HTMLButtonElement);
    const to = {
      ArrowUp: at - 1,
      ArrowDown: (at + 1) % choices.length,
      Home: 0,
      End: -1,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    choices.at(to)!.focus();
  });
  explode.addEventListener("input", () => cb.onExplode(explode.valueAsNumber));

  return {
    get showsPins() {
      return pins.ariaPressed === "true";
    },
    render(next: ViewState) {
      state = next;
      const { layerMode, layer, layers, comesApart } = next;
      const label = SIDES.find(([name]) => name === next.side)?.[1];
      const at = SIDES.findIndex(([name]) => name === next.side);
      const after = SIDES[at + 1]?.[1].toLowerCase();
      side.ariaPressed = String(next.side !== null);
      side.querySelector("span")!.textContent = label ?? "2D";
      if (!next.side)
        setTip(side, "See it flat, from the front", { more: "Again for the other sides" });
      else setTip(side, after ? `Now from the ${after}` : "Back to 3D");
      $("fly").ariaPressed = String(next.flying);
      setTip(
        focus,
        next.canEnter ? "Focus on what is selected" : "Focus on what is selected, or on all of it",
        {
          keys: "F",
          more: next.canEnter ? "Double click to look inside" : undefined,
        },
      );

      const top = layers - 1;
      layerInput.max = String(Math.max(1, top));
      layerInput.value = String(layerMode === "all" ? top : layer);
      layerInput.disabled = top < 1;
      layerButton.classList.toggle("in-use", layerMode !== "all" && top > 0);
      const [from, to] = [layerMode === "above" ? layer : 0, layerMode === "below" ? layer : top];
      const text =
        layerMode === "all" || (layerMode !== "single" && from === 0 && to === top)
          ? "All"
          : layerMode === "single" || from === to
            ? String(layer)
            : `${from}–${to}`;
      layerText.textContent = text;
      layerInput.ariaValueText = text;
      for (const choice of choices)
        choice.ariaChecked = String(choice.dataset.layers === layerMode);

      explode.disabled = !comesApart;
      explode.value = String(next.explode);
      $("explode-text").textContent = explode.ariaValueText = `${next.explode}%`;
    },
  };
}
