// The little settings panel behind the gear, whose choices this browser remembers.
import type { HoverStyle } from "../scene/viewer";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const KEYS = {
  style: "hover-style",
  width: "hover-width",
  notes: "show-notes",
  hitboxes: "show-hitboxes",
};

interface SettingsCallbacks {
  /** Runs at once too, with what was saved. */
  onHoverStyle: (style: HoverStyle, width: number) => void;
  onNotes: () => void;
  /** Runs at once too, with what was saved. */
  onHitboxes: (show: boolean) => void;
}

export function setUpSettings({ onHoverStyle, onNotes, onHitboxes }: SettingsCallbacks) {
  const button = $("settings-button");
  const panel = $("settings");
  const width = $<HTMLInputElement>("hover-width");
  const notes = $<HTMLInputElement>("badges");
  const hitboxes = $<HTMLInputElement>("hitboxes");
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
  panel.addEventListener("beforetoggle", (event) => {
    if ((event as ToggleEvent).newState !== "open") return;
    const { left, top } = button.getBoundingClientRect();
    panel.style.top = `${top}px`;
    panel.style.right = `${document.documentElement.clientWidth - left + 8}px`;
  });
  applyHover();
  onHitboxes(hitboxes.checked);
}
