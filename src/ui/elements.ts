import { describe } from "./tips";

export const escape = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", className = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

/** A button for what cannot be undone: the first click only asks. */
export function confirmButton(text: string, question: string, onConfirm: () => unknown) {
  const button = element("button", text, "danger-btn");
  button.type = "button";
  let asked = false;
  const reset = () => {
    asked = false;
    button.textContent = text;
  };
  button.addEventListener("click", () => {
    if (asked) {
      reset();
      return onConfirm();
    }
    asked = true;
    button.textContent = question;
  });
  button.addEventListener("blur", reset);
  return button;
}

/** What the browser shows for a "title" comes late and looks like nothing else here: see tips.ts for "data-tip". */
type Attributes = Record<string, Attribute | ((event: never) => void)> & { title?: never };
type Attribute = string | number | boolean | null | undefined;
type Child = Node | string | null | undefined | false;

/**
 * An element with its attributes and what is in it. One that is `null`, `undefined` or `false` is left out, and `true` is
 * for those without a value, such as `disabled`. Those for accessibility say "true" or "false" instead. A function is
 * called on the event of that name.
 */
export function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Attributes = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (typeof value === "function") node.addEventListener(name, value as EventListener);
    else if (typeof value === "boolean" && name.startsWith("aria-"))
      node.setAttribute(name, String(value));
    else if (value === true) node.setAttribute(name, "");
    else if (value !== null && value !== undefined && value !== false)
      node.setAttribute(name, String(value));
  }
  node.append(
    ...children.filter((child) => child !== null && child !== undefined && child !== false),
  );
  if (node.dataset.tip) describe(node);
  return node;
}

/** A drawing in the style of the other buttons, from the path of an SVG. */
export function drawing(path: string) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const line = document.createElementNS("http://www.w3.org/2000/svg", "path");
  line.setAttribute("d", path);
  svg.append(line);
  return svg;
}
