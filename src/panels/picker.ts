// The schematic on show: its name, tags and variants, at the top of the source panel.
import { setTip } from "../ui/tips";
import {
  currentPath,
  families,
  findEntry,
  TIER_LABELS,
  variantsOf,
  type Entry,
} from "../library/catalog";
import { readDescription } from "./description";
import { element } from "../ui/elements";
import { ATTRIBUTES, attributeLabel, attributeTitle, readTags } from "../language/tags";
import type { DocumentNode } from "../language/ast";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export interface PickerCallbacks {
  /** Shows another variant, in place of what is in the editor. */
  onVariant(entry: Entry): void;
  /** Loads the variants of what someone shares, as far as that is needed. */
  loadVariants(entry: Entry): Promise<unknown>;
  /** What can be done with the entry, such as deleting it, or with what is not in the library yet. */
  actions(entry: Entry | undefined): HTMLElement[];
}

/** The variants of the schematic on show and what can be done with it. */
export function createPicker(cb: PickerCallbacks) {
  const variantsBar = $("variants");
  const actionsBar = $("schematic-actions");
  let entry: Entry | undefined;

  function render() {
    const choices = element("div", "", "segments");
    choices.role = "group";
    choices.ariaLabel = "Variant";
    for (const variant of entry ? variantsOf(entry) : []) {
      const button = element("button", variant.variant ?? variant.name);
      button.type = "button";
      button.ariaPressed = String(variant.key === entry?.key);
      button.addEventListener("click", () => {
        if (variant.key !== entry?.key) cb.onVariant(variant);
      });
      choices.append(button);
    }
    variantsBar.hidden = choices.childElementCount < 2;
    variantsBar.replaceChildren(element("span", "Variant", "muted"), choices);

    actionsBar.replaceChildren(...cb.actions(entry));
  }

  return {
    show(next: Entry | undefined) {
      entry = next;
      render();
      if (next?.origin !== "community") return;
      void cb.loadVariants(next).then(() => {
        if (entry === next) render();
      });
    },
  };
}

/** The entry at a path, which may also name a family: that gives its first variant. */
export function findPath(path: string): Entry | undefined {
  const now = currentPath(path);
  return families.find(({ id }) => id === now)?.variants[0] ?? findEntry(path);
}

/** Describes the text as it is now, edits included. `onLabel` is called with a clicked tag. */
export function describeDocument(
  doc: DocumentNode,
  size: number[],
  onLabel: (label: { group: string; value: string }) => void,
) {
  const name = doc.title || "Untitled";
  $("schematic-name").textContent = name;

  const link = (text: string, className: string, group: string, value: string) => {
    const button = element("button", text, className);
    button.type = "button";
    setTip(button, "Browse schematics like this");
    button.addEventListener("click", () => onLabel({ group, value }));
    return button;
  };
  const fact = (title: string, ...values: HTMLElement[]) => {
    const node = element("span", "", "fact");
    node.append(element("span", title, "muted"), ...values);
    return node;
  };
  $("schematic-facts").replaceChildren(
    ...(doc.tier
      ? [fact("Type", link(TIER_LABELS[doc.tier].replace(/s$/, ""), "fact-link", "type", doc.tier))]
      : []),
    ...ATTRIBUTES.flatMap((name) => {
      const values = doc.attributes[name] ?? [];
      if (!values.length) return [];
      const links = values.map((v) => link(attributeLabel(name, v), "fact-link", name, v));
      return [fact(attributeTitle(name), ...links)];
    }),
    fact("Size", element("span", size.join("×"))),
  );

  const tags = $("schematic-tags");
  tags.replaceChildren(
    ...readTags(doc.tags.join(",")).map((tag) => link(`#${tag}`, "tag", "tag", tag)),
  );
  tags.hidden = !tags.childElementCount;

  const description = $("schematic-description");
  description.replaceChildren(
    ...readDescription(doc.description ?? "").map((part) => {
      if (part.kind === "text") return element("p", part.text);
      const list = element(part.kind === "steps" ? "ol" : "ul");
      list.append(...part.items.map((item) => element("li", item)));
      return list;
    }),
  );
  description.hidden = !description.childElementCount;
}
