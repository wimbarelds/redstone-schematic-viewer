// The little settings panel behind the gear, whose choices this browser remembers.
import type { Shading } from "../deepslate/renderer";
import type { HoverStyle } from "../scene/viewer";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const KEYS = {
  style: "hover-style",
  width: "hover-width",
  notes: "show-notes",
  hitboxes: "show-hitboxes",
  legendKeys: "show-legend-keys",
  sideShading: "side-shading",
  cornerShading: "corner-shading",
};

interface SettingsCallbacks {
  /** Runs at once too, with what was saved. */
  onHoverStyle: (style: HoverStyle, width: number) => void;
  onNotes: () => void;
  /** Runs at once too, with what was saved. */
  onHitboxes: (show: boolean) => void;
  /** Whether the materials list shows the legend symbols. Runs at once too, with what was saved. */
  onLegendKeys: (show: boolean) => void;
  /** Runs at once too, with what was saved. */
  onShading: (shading: Shading) => void;
}

export function setUpSettings(callbacks: SettingsCallbacks) {
  const { onHoverStyle, onNotes, onHitboxes, onLegendKeys, onShading } = callbacks;
  const button = $("settings-button");
  const panel = $("settings");
  const width = $<HTMLInputElement>("hover-width");
  const notes = $<HTMLInputElement>("badges");
  const hitboxes = $<HTMLInputElement>("hitboxes");
  const legendKeys = $<HTMLInputElement>("legend-keys");
  const styles = [...panel.querySelectorAll<HTMLInputElement>('[name="hover-style"]')];

  const savedStyle = localStorage.getItem(KEYS.style);
  for (const input of styles) if (input.value === savedStyle) input.checked = true;
  // The slider itself keeps the number within its limits.
  const savedWidth = localStorage.getItem(KEYS.width);
  if (savedWidth) width.value = savedWidth;
  notes.checked = localStorage.getItem(KEYS.notes) !== "0";

  function applyHover() {
    const style = styles.find(({ checked }) => checked)!.value as HoverStyle;
    $("hover-width-text").textContent = width.ariaValueText = `${width.value} px`;
    onHoverStyle(style, Number(width.value));
    return style;
  }
  $("hover-settings").addEventListener("input", () => {
    localStorage.setItem(KEYS.style, applyHover());
    localStorage.setItem(KEYS.width, width.value);
  });
  notes.addEventListener("change", () => {
    localStorage.setItem(KEYS.notes, notes.checked ? "1" : "0");
    onNotes();
  });
  hitboxes.checked = localStorage.getItem(KEYS.hitboxes) === "1";
  hitboxes.addEventListener("change", () => {
    localStorage.setItem(KEYS.hitboxes, hitboxes.checked ? "1" : "0");
    onHitboxes(hitboxes.checked);
  });
  legendKeys.checked = localStorage.getItem(KEYS.legendKeys) === "1";
  legendKeys.addEventListener("change", () => {
    localStorage.setItem(KEYS.legendKeys, legendKeys.checked ? "1" : "0");
    onLegendKeys(legendKeys.checked);
  });
  const sides = $<HTMLInputElement>("side-shading");
  const corners = $<HTMLInputElement>("corner-shading");
  function applyShading() {
    for (const slider of [sides, corners])
      $(`${slider.id}-text`).textContent = slider.ariaValueText = `${slider.value}%`;
    onShading({ sides: Number(sides.value) / 100, corners: Number(corners.value) / 100 });
  }
  for (const [slider, key] of [
    [sides, KEYS.sideShading],
    [corners, KEYS.cornerShading],
  ] as const) {
    slider.value = localStorage.getItem(key) ?? slider.value;
    slider.addEventListener("input", () => {
      localStorage.setItem(key, slider.value);
      applyShading();
    });
  }
  panel.addEventListener("beforetoggle", (event) => {
    if ((event as ToggleEvent).newState !== "open") return;
    const { left, top } = button.getBoundingClientRect();
    panel.style.top = `${top}px`;
    panel.style.right = `${document.documentElement.clientWidth - left + 8}px`;
  });
  applyHover();
  onHitboxes(hitboxes.checked);
  onLegendKeys(legendKeys.checked);
  applyShading();
}
