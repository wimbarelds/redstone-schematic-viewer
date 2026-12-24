// The dialog for finding a schematic: a search box, filters made from the library, and pictures.
import {
  FEATURES,
  facetCounts,
  makeItem,
  search,
  type Filters,
  type Item,
  type Result,
} from "./browse-filter";
import { families, onCatalogChange, TIER_LABELS, TIERS, type Entry } from "./catalog";
import { element } from "./elements";
import { materialName } from "./materials";
import { createLazyPictures, type Previews } from "./previews";
import { ATTRIBUTES, attributeLabel, attributeTitle, LAYOUTS, type Attribute } from "./tags";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const isAttribute = (group: string): group is Attribute =>
  (ATTRIBUTES as readonly string[]).includes(group);

function labelOf(group: string, value: string) {
  if (group === "type") return TIER_LABELS[value as keyof typeof TIER_LABELS];
  if (group === "feature") return FEATURES[value as keyof typeof FEATURES];
  if (group === "block") return materialName(value);
  return isAttribute(group) ? attributeLabel(group, value) : value;
}

export interface Browser {
  /** Opens the dialog, showing only what has this tag or attribute if one is given. */
  open(only?: { group: string; value: string }): void;
}

export function createBrowser(
  previews: Previews,
  onOpen: (entry: Entry) => void,
  shownPath: () => string | undefined,
): Browser {
  const dialog = $<HTMLDialogElement>("browse-dialog");
  const searchBox = $<HTMLInputElement>("browse-search");
  const sort = $<HTMLSelectElement>("browse-sort");
  const panel = $<HTMLDetailsElement>("browse-filters");
  const facets = $("browse-facets");
  const blockInput = $<HTMLInputElement>("browse-block");
  const chosen = $("browse-chosen");
  const grid = $("browse-grid");
  const pictures = createLazyPictures(grid);

  let items: Item[] | undefined;
  let results: Result[] = [];
  const filters: Filters = new Map();

  function toggle(group: string, value: string) {
    const values = filters.get(group) ?? new Set();
    if (!values.delete(value)) values.add(value);
    filters.set(group, values);
    refresh();
  }

  function clear() {
    filters.clear();
    searchBox.value = "";
  }

  function facetButton(group: string, value: string, count: number) {
    const button = element("button", "", "facet");
    button.type = "button";
    button.dataset.facet = `${group}=${value}`;
    button.ariaPressed = String(filters.get(group)?.has(value) ?? false);
    button.append(element("span", String(count), "muted"), element("span", labelOf(group, value)));
    button.addEventListener("click", () => toggle(group, value));
    return button;
  }

  function renderFacets(all: Item[]) {
    const groups: Array<[group: string, title: string, order?: readonly string[]]> = [
      ["type", "Type", TIERS],
      ...ATTRIBUTES.map((name): [string, string, string[]?] => [
        name,
        attributeTitle(name),
        name === "layout" ? LAYOUTS : undefined,
      ]),
      ["tag", "Tags"],
      ["feature", "Features"],
    ];
    // The buttons are made anew, so put the focus back on the one that was used.
    const focused = (document.activeElement as HTMLElement | null)?.dataset.facet;
    facets.replaceChildren(
      ...groups.flatMap(([group, title, order]) => {
        const values = facetCounts(all, searchBox.value, filters, group);
        if (!values.length) return [];
        if (order) values.sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
        const section = element("div", "", "facet-group");
        section.role = "group";
        section.ariaLabel = title;
        const list = element("div", "", "facet-list");
        list.append(...values.map(([value, count]) => facetButton(group, value, count)));
        section.append(element("h3", title), list);
        return [section];
      }),
    );
    if (focused)
      facets.querySelector<HTMLElement>(`[data-facet="${CSS.escape(focused)}"]`)?.focus();

    $("browse-blocks").replaceChildren(
      ...facetCounts(all, searchBox.value, filters, "block").map(([id]) => {
        const option = element("option");
        option.value = materialName(id);
        return option;
      }),
    );
  }

  function renderChosen() {
    const chips = [...filters].flatMap(([group, values]) =>
      [...values].map((value) => {
        const chip = element("button", `${labelOf(group, value)} ✕`, "chip");
        chip.type = "button";
        chip.title = "Remove this filter";
        chip.addEventListener("click", () => toggle(group, value));
        return chip;
      }),
    );
    const reset = element("button", "Clear all", "link-button");
    reset.type = "button";
    reset.addEventListener("click", () => {
      clear();
      refresh();
      searchBox.focus();
    });
    const count = element("span", `${results.length} of ${families.length} schematics`, "muted");
    count.role = "status";
    chosen.replaceChildren(count, ...chips, ...(chips.length || searchBox.value ? [reset] : []));
  }

  function tile({ item: { entry, facts } }: Result) {
    const button = element("button", "", "add-tile browse-tile");
    button.type = "button";
    if (entry.path === shownPath()) {
      button.classList.add("selected");
      button.ariaCurrent = "true";
    }
    const box = element("div", "", "add-tile-thumb");
    pictures.add(box, () => previews.thumbnail(entry));

    const variants = families.find(({ id }) => id === entry.familyId)!.variants.length;
    const details = element("span", "", "browse-tile-details");
    for (const category of entry.attributes.category ?? [])
      details.append(element("span", attributeLabel("category", category)));
    details.append(element("span", facts.size.join("×"), "muted"));
    if (variants > 1) details.append(element("span", `${variants} variants`, "variant-count"));
    if (entry.isLocal) details.append(element("span", "local", "local-pill"));
    button.append(
      box,
      element("span", entry.name, "add-tile-name"),
      details,
      element("span", entry.tags.map((tag) => `#${tag}`).join("  "), "add-tile-sub"),
    );
    button.addEventListener("click", () => choose(entry));
    return button;
  }

  function choose(entry: Entry) {
    dialog.close();
    // Opening it again would only throw away any edits.
    if (entry.path !== shownPath()) onOpen(entry);
  }

  function refresh() {
    if (!dialog.open) return;
    // In the order of each family, so that its standard variant comes first.
    items ??= families.flatMap(({ variants }) =>
      variants.map((entry) => makeItem(entry, previews.factsOf(entry))),
    );
    const bySize = { small: 1, large: -1 }[sort.value] ?? 0;
    results = search(items, searchBox.value, filters).sort(
      (a, b) =>
        a.rank - b.rank ||
        bySize * (a.item.facts.count - b.item.facts.count) ||
        a.item.entry.name.localeCompare(b.item.entry.name),
    );
    pictures.stop();
    grid.replaceChildren(
      ...(results.length
        ? results.map(tile)
        : [element("p", "No schematics match. Remove a filter or search for less.", "muted")]),
    );
    renderFacets(items);
    renderChosen();
  }

  searchBox.addEventListener("input", refresh);
  searchBox.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || !results.length) return;
    event.preventDefault();
    choose(results[0].item.entry);
  });
  sort.addEventListener("change", refresh);
  blockInput.addEventListener("input", () => {
    const wanted = blockInput.value.trim().toLowerCase();
    const ids = new Set(items?.flatMap(({ facts }) => facts.blockIds));
    const id = [...ids].find((b) => b === wanted || materialName(b).toLowerCase() === wanted);
    // Typing "glass" could go on to be another block, so wait for Enter or a pick from the list.
    if (id && !filters.get("block")?.has(id)) blockInput.dataset.match = id;
    else delete blockInput.dataset.match;
  });
  blockInput.addEventListener("change", () => {
    const id = blockInput.dataset.match;
    if (!id) return;
    delete blockInput.dataset.match;
    blockInput.value = "";
    toggle("block", id);
  });

  $("browse-close").addEventListener("click", () => dialog.close());
  let pressedOutside = false;
  dialog.addEventListener("pointerdown", (event) => (pressedOutside = event.target === dialog));
  dialog.addEventListener("click", (event) => {
    if (pressedOutside && event.target === dialog) dialog.close();
  });
  dialog.addEventListener("close", () => pictures.stop());
  onCatalogChange(() => {
    items = undefined;
    refresh();
  });

  return {
    open(only) {
      if (only) {
        clear();
        filters.set(only.group, new Set([only.value]));
      }
      // On a small screen the filters would push the results out of view.
      panel.open = !window.matchMedia("(max-width: 800px)").matches;
      dialog.showModal();
      refresh();
      searchBox.focus();
      searchBox.select();
    },
  };
}
