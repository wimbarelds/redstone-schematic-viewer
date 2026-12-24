// The schematic on show: its name, tags and variants, at the top of the source panel.
import {
  currentPath,
  families,
  onCatalogChange,
  removeFromLocalLibrary,
  TIER_LABELS,
  type Entry,
  type Family,
} from "./catalog";
import { element } from "./elements";
import { ATTRIBUTES, attributeLabel, attributeTitle, readTags } from "./tags";
import type { DocumentNode } from "./v2/ast";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** Opened by a visit without a link, as a small example of what the app does. */
const FIRST = "components/comparator-pulse-extender";

export interface PickerHandle {
  selectEntry(path: string): void;
  /** Lets go of the schematic, when another text takes its place. */
  release(): void;
}

/** The family behind a path, which may name the family itself or one of its variants. */
export const familyOf = (path: string) => {
  const now = currentPath(path);
  return families.find((f) => f.id === now || f.variants.some((v) => v.path === now));
};

const entryAt = (family: Family, path?: string) =>
  family.variants.find((v) => path !== undefined && v.path === currentPath(path)) ??
  family.variants[0];

/** `initialPath` is the schematic to open with. */
export function createPicker(onPick: (entry: Entry) => void, initialPath = FIRST): PickerHandle {
  const variantsBar = $("variants");
  let family: Family | undefined;
  let entry: Entry | undefined;

  function renderVariants() {
    const items: HTMLElement[] = [];
    if (family && family.variants.length > 1) {
      const choices = element("div", "", "segments");
      choices.role = "group";
      choices.ariaLabel = "Variant";
      for (const variant of family.variants) {
        const button = element("button", variant.variant ?? variant.name);
        button.type = "button";
        button.ariaPressed = String(variant.key === entry?.key);
        button.addEventListener("click", () => show(variant.path));
        choices.append(button);
      }
      items.push(element("span", "Variant", "muted"), choices);
    }
    if (entry?.isLocal) {
      const { path } = entry;
      const remove = element("button", "Delete local", "danger-btn");
      remove.type = "button";
      remove.title = `Remove "${path}" from browser storage`;
      remove.addEventListener("click", () => removeFromLocalLibrary(path));
      items.push(remove);
    }
    variantsBar.hidden = !items.length;
    variantsBar.replaceChildren(...items);
  }

  function show(path: string) {
    family = familyOf(path) ?? families[0];
    entry = entryAt(family, path);
    renderVariants();
    onPick(entry);
  }

  onCatalogChange(() => {
    if (!entry) return;
    // The catalog was rebuilt, so find the same schematic in it, unless it was deleted.
    const { path } = entry;
    const next = familyOf(path);
    if (!next) return show(FIRST);
    family = next;
    entry = entryAt(next, path);
    renderVariants();
    if (entry.path !== path) onPick(entry);
  });

  show(initialPath);

  return {
    selectEntry(path) {
      if (familyOf(path)) show(path);
    },
    release() {
      family = entry = undefined;
      renderVariants();
    },
  };
}

/** Describes the text as it is now, edits included. `onLabel` is called with a clicked tag. */
export function describeDocument(
  doc: DocumentNode,
  size: number[],
  onLabel: (label: { group: string; value: string }) => void,
) {
  const name = doc.title || "Untitled";
  $("schematic-name").textContent = name;
  document.title = `${name} · Redstone Schematic Viewer`;

  const link = (text: string, className: string, group: string, value: string) => {
    const button = element("button", text, className);
    button.type = "button";
    button.title = "Browse schematics like this";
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
}
