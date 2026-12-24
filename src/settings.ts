// The little settings panel behind the gear, whose choices this browser remembers.
import type { HoverStyle } from "./viewer";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const KEYS = { style: "hover-style", width: "hover-width", notes: "show-notes" };

interface SettingsCallbacks {
  /** Runs at once too, with what was saved. */
  onHoverStyle: (style: HoverStyle, width: number) => void;
  onNotes: () => void;
}

export function setUpSettings({ onHoverStyle, onNotes }: SettingsCallbacks) {
  const button = $("settings-button");
  const panel = $("settings");
  const width = $<HTMLInputElement>("hover-width");
  const notes = $<HTMLInputElement>("badges");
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
  panel.addEventListener("beforetoggle", (event) => {
    if ((event as ToggleEvent).newState !== "open") return;
    const { right, bottom } = button.getBoundingClientRect();
    panel.style.top = `${bottom + 6}px`;
    panel.style.right = `${document.documentElement.clientWidth - right}px`;
  });
  applyHover();
}
