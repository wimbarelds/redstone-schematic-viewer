// The menu for how the block under the pointer is outlined, which this browser remembers.
import type { HoverStyle } from "./viewer";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const STYLE_KEY = "hover-style";
const WIDTH_KEY = "hover-width";

export function setUpHoverMenu(onChange: (style: HoverStyle, width: number) => void) {
  const button = $("hover-button");
  const menu = $("hover-menu");
  const width = $<HTMLInputElement>("hover-width");
  const styles = [...menu.querySelectorAll<HTMLInputElement>('[name="hover-style"]')];

  const savedStyle = localStorage.getItem(STYLE_KEY);
  for (const input of styles) if (input.value === savedStyle) input.checked = true;
  // The slider itself keeps the number within its limits.
  const savedWidth = localStorage.getItem(WIDTH_KEY);
  if (savedWidth) width.value = savedWidth;

  function apply() {
    const style = styles.find(({ checked }) => checked)!.value as HoverStyle;
    $("hover-width-text").textContent = width.ariaValueText = `${width.value} px`;
    onChange(style, Number(width.value));
    return style;
  }
  menu.addEventListener("input", () => {
    localStorage.setItem(STYLE_KEY, apply());
    localStorage.setItem(WIDTH_KEY, width.value);
  });
  menu.addEventListener("beforetoggle", (event) => {
    if ((event as ToggleEvent).newState !== "open") return;
    const { left, bottom } = button.getBoundingClientRect();
    menu.style.top = `${bottom + 6}px`;
    menu.style.left = `min(${left}px, 100vw - 268px)`;
  });
  apply();
}
