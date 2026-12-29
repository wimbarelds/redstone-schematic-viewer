// What names say with Ctrl held: where they come from, or what they mean. Those that were defined somewhere are
// underlined too, and can be clicked to go there.
import {
  describeBuiltinVar,
  describeFunction,
  describeOption,
  describeOptionValue,
  describeShape,
  describeShapeParam,
  type OptionsOf,
} from "../language/completions";
import type { TokenizeOptions } from "../language/highlight";
import { BLOCK_ALIASES } from "../language/parser";
import type { Definition, Mention } from "../language/references";
import { materialName } from "../minecraft/materials";
import { itemTitle, readItem, writeItem } from "../minecraft/titles";
import { codeHtml } from "../ui/code";
import { escape } from "../ui/elements";
import type { Box } from "../ui/tooltip";
import type { CanvasEditor } from "./canvas-editor";
import { hasCtrl } from "./keys";

const KINDS: Record<Definition["kind"], string> = {
  param: "param",
  derived: "derived value",
  import: "import",
  legend: "legend symbol",
  slice: "slice",
  shape: "shape",
  subcomponent: "subcomponent",
  note: "note",
  schematic: "schematic",
};
const LONGEST = 160;

/** Where a name comes from, such as `param of subcomponent "panel"`. */
export function originOf({ kind, within, path }: Definition): string {
  if (kind === "schematic") return "schematic, opens it";
  const from = within ? `${within}${path ? ` in ${path}` : ""}` : (path ?? "this schematic");
  return `${KINDS[kind]} of ${from}`;
}

const titled = (name: string, what: string) =>
  `<b>${escape(name)}</b> <span class="muted">${escape(what)}</span>`;

const shortened = (text: string) => (text.length > LONGEST ? `${text.slice(0, LONGEST)}…` : text);

/** `options` are for the colours, and `uses` is only for the place that defines it. */
export function describeDefinition(
  definition: Definition,
  options: TokenizeOptions,
  now?: string,
  uses?: number,
): string {
  const { kind, name, value } = definition;
  const isText = kind === "note" || kind === "schematic";
  const written = isText ? escape(shortened(value)) : codeHtml(shortened(value), options);
  const lines = [
    titled(name, originOf(definition)),
    ...(value
      ? [`<div>${kind === "subcomponent" || kind === "shape" ? "Params: " : ""}${written}</div>`]
      : []),
    ...(now === undefined || now === value.split(" {")[0]
      ? []
      : [`<div class="muted">Now ${codeHtml(shortened(now), options)}</div>`]),
    ...(uses === undefined
      ? []
      : [`<div class="muted">${uses ? `Used ${uses}×` : "Not used"} in this schematic</div>`]),
  ];
  return `<div class="text origin">${lines.join("")}</div>`;
}

interface Known {
  isBlock: (id: string) => boolean;
  isItem: (id: string) => boolean;
  icon: (id: string) => string;
  itemIcon: (id: string, potion?: string) => string;
}

/** What a name is that no schematic defines, if it is anything. */
export function describeMention({ kind, name, of }: Mention, known: Known): string | undefined {
  const words = (what: string, about?: { syntax?: string; detail?: string }) => {
    if (!about) return undefined;
    const lines = [about.detail && escape(about.detail), about.syntax && codeHtml(about.syntax)];
    const shown = lines.filter(Boolean).map((line) => `<div>${line}</div>`);
    return `<div class="text origin">${titled(name, what)}${shown.join("")}</div>`;
  };
  const picture = (id: string, what: string, icon: string, title = materialName(id)) =>
    `<div class="text origin pictured"><img alt="" src="${icon}"><div>${titled(title, what)}<div><code>${escape(id)}</code></div></div></div>`;
  switch (kind) {
    case "function":
      return words("function", describeFunction(name));
    case "option":
      return words("option", describeOption(of as OptionsOf, name));
    case "value":
      return words(`value of ${of}`, describeOptionValue(of!, name));
    case "shape":
      return words(name === "polygon" ? "shape" : "ready-made shape", describeShape(name));
    case "shape-param":
      return words("param of a ready-made shape", describeShapeParam(name));
    case "item": {
      const item = readItem(name, known.isItem);
      if (typeof item === "string") return undefined;
      const { id, potion } = item;
      return picture(writeItem(item), "item", known.itemIcon(id, potion), itemTitle(id, potion));
    }
    case "word": {
      const id = Object.hasOwn(BLOCK_ALIASES, name) ? BLOCK_ALIASES[name] : name;
      return known.isBlock(id)
        ? picture(id, "block", known.icon(id))
        : words("built-in value", describeBuiltinVar(name));
    }
  }
}

/** What the tooltip says about a part of the text, and where that leads. */
export interface Hint {
  start: number;
  end: number;
  html: string;
  opens?: Definition;
}

interface Links {
  hintAt: (offset: number) => Hint | undefined;
  open: (definition: Definition) => void;
  tooltip: { show(html: string, box: Box, x: number, y: number): void; hide(): void };
}

export function attachLinks(editor: CanvasEditor, { hintAt, open, tooltip }: Links) {
  const { textarea } = editor;
  let pointer: { x: number; y: number } | undefined;
  let shown: Hint | undefined;

  function show(held: boolean) {
    const offset = held && pointer ? editor.offsetAt(pointer.x, pointer.y) : undefined;
    const hint = offset === undefined ? undefined : hintAt(offset);
    if (hint?.start === shown?.start && hint?.html === shown?.html) return;
    shown = hint;
    editor.setLink(hint?.opens ? hint : null);
    textarea.classList.toggle("on-link", hint?.opens !== undefined);
    if (hint) tooltip.show(hint.html, editor.boxOf(hint), pointer!.x, pointer!.y);
    else tooltip.hide();
  }

  textarea.addEventListener("mousemove", (event) => {
    pointer = { x: event.clientX, y: event.clientY };
    show(hasCtrl(event) && !event.buttons);
  });
  textarea.addEventListener("mouseleave", () => {
    pointer = undefined;
    show(false);
  });
  const onKey = (event: KeyboardEvent) => {
    if (pointer) show(hasCtrl(event));
  };
  window.addEventListener("keydown", onKey);
  window.addEventListener("keyup", onKey);
  window.addEventListener("blur", () => show(false));
  textarea.addEventListener("scroll", () => show(false));
  textarea.addEventListener("input", () => show(false));

  textarea.addEventListener("click", (event) => {
    if (!hasCtrl(event) || textarea.selectionStart !== textarea.selectionEnd) return;
    pointer = { x: event.clientX, y: event.clientY };
    show(true);
    if (!shown?.opens) return;
    const { opens } = shown;
    show(false);
    open(opens);
  });
}
