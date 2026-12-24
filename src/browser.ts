// The page for finding a schematic: a search box, filters made from the library, and pictures.
import {
  FEATURES,
  facetCounts,
  makeItem,
  search,
  type Filters,
  type Item,
  type Result,
} from "./browse-filter";
import {
  addCommunity,
  families,
  inLibrary,
  onCatalogChange,
  TIER_LABELS,
  TIERS,
  type Entry,
} from "./catalog";
import { element } from "./elements";
import { materialName } from "./materials";
import { account, isOnline, listShared } from "./online/account";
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
  /** Shows the page as it was left, or hides it. */
  setVisible(visible: boolean): void;
  /** Leaves only what has this tag or attribute. */
  filterBy(only: { group: string; value: string }): void;
}

export function createBrowser(
  previews: Previews,
  onOpen: (entry: Entry) => void,
  shown: () => Entry | undefined,
): Browser {
  const searchBox = $<HTMLInputElement>("browse-search");
  const sort = $<HTMLSelectElement>("browse-sort");
  const panel = $<HTMLDetailsElement>("browse-filters");
  const facets = $("browse-facets");
  const blockInput = $<HTMLInputElement>("browse-block");
  const chosen = $("browse-chosen");
  const grid = $("browse-grid");
  const pictures = createLazyPictures(grid);

  const tabs = $("browse-tabs");
  tabs.hidden = !isOnline;

  let items: Item[] | undefined;
  const itemCache = new WeakMap<Entry, Item>();
  /** What everyone shares, as far as it is loaded, for the words that were searched for. */
  let community: { query: string; entries: Entry[]; next?: string } | undefined;
  let place: "library" | "community" = "library";
  let status = "";
  let visible = false;
  /** How far the results were scrolled when the page was left. */
  let scrolled = 0;
  /** Whether you may have shared something since the list was loaded. */
  let stale = false;
  let request = 0;
  let timer = 0;
  let results: Result[] = [];
  const filters: Filters = new Map();

  const query = () => searchBox.value.trim();
  /** Whether the server has done the searching, which also looks at notes and the like. */
  const searched = () => place === "community" && community?.query === query();

  async function load(more = false) {
    const mine = ++request;
    const words = query();
    status = "Loading…";
    refresh();
    try {
      const found = await listShared(words, more ? community?.next : "");
      if (mine !== request) return;
      const known = more ? (community?.entries ?? []) : [];
      community = {
        query: words,
        entries: [...new Set([...known, ...addCommunity(found)])],
        next: found.next,
      };
      stale = false;
      status = "";
    } catch (error) {
      if (mine !== request) return;
      status = (error as Error).message;
    }
    items = undefined;
    refresh();
  }

  function setPlace(next: typeof place) {
    place = next;
    // When something was saved is only known of what is shared.
    const newest = sort.querySelector<HTMLOptionElement>('[value="new"]')!;
    newest.hidden = place === "library";
    if (sort.value === (newest.hidden ? "new" : "name"))
      sort.value = newest.hidden ? "name" : "new";
    for (const tab of tabs.querySelectorAll("button"))
      tab.ariaPressed = String(tab.dataset.place === place);
    items = undefined;
    request++;
    status = "";
    if (place === "community") void load();
    else refresh();
  }

  function readItems(): Item[] {
    const from =
      place === "community"
        ? (community?.entries ?? [])
        : // In the order of each family, so that its standard variant comes first.
          families.flatMap(({ variants }) => variants);
    return from.flatMap((entry) => {
      try {
        const item = itemCache.get(entry) ?? makeItem(entry, previews.factsOf(entry));
        itemCache.set(entry, item);
        return [item];
      } catch (error) {
        // One that cannot be read should not take the others down.
        console.error(entry.path, error);
        return [];
      }
    });
  }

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
    const words = searched() ? "" : searchBox.value;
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
        const values = facetCounts(all, words, filters, group);
        if (!values.length) return [];
        if (order) values.sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
        const section = element("div", "", "facet-group");
        section.role = "group";
        section.ariaLabel = title;
        const list = element("div", "", "facet-list");
        list.append(...values.map(([value, count]) => facetButton(group, value, count)));
        section.append(element("h2", title), list);
        return [section];
      }),
    );
    if (focused)
      facets.querySelector<HTMLElement>(`[data-facet="${CSS.escape(focused)}"]`)?.focus();

    $("browse-blocks").replaceChildren(
      ...facetCounts(all, words, filters, "block").map(([id]) => {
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
      searchChanged();
      searchBox.focus();
    });
    const total = new Set(items?.map(({ entry }) => entry.familyId)).size;
    const text = `${results.length} of ${total}${community?.next && place === "community" ? "+" : ""} schematics`;
    const count = element("span", status || text, "muted");
    count.role = "status";
    chosen.replaceChildren(count, ...chips, ...(chips.length || searchBox.value ? [reset] : []));
  }

  function tile({ item: { entry, facts } }: Result) {
    const button = element("button", "", "add-tile browse-tile");
    button.type = "button";
    if (entry.key === shown()?.key) {
      button.classList.add("selected");
      button.ariaCurrent = "true";
    }
    const box = element("div", "", "add-tile-thumb");
    pictures.add(box, () => previews.thumbnail(entry));

    const variants = items!.filter((item) => item.entry.familyId === entry.familyId).length;
    const details = element("span", "", "browse-tile-details");
    for (const category of entry.attributes.category ?? [])
      details.append(element("span", attributeLabel("category", category)));
    details.append(element("span", facts.size.join("×"), "muted"));
    if (variants > 1) details.append(element("span", `${variants} variants`, "variant-count"));
    if (entry.by) details.append(element("span", `by ${entry.by}`));
    if (place === "community" && inLibrary(entry.path))
      details.append(element("span", "in your library", "local-pill"));
    if (entry.origin === "browser" && account())
      details.append(element("span", "only in this browser", "local-pill"));
    button.append(
      box,
      element("span", entry.name, "add-tile-name"),
      details,
      element("span", entry.tags.map((tag) => `#${tag}`).join("  "), "add-tile-sub"),
    );
    button.addEventListener("click", () => onOpen(entry));
    return button;
  }

  function refresh() {
    if (!visible) return;
    items ??= readItems();
    const bySize = { small: 1, large: -1 }[sort.value] ?? 0;
    results = search(items, searchBox.value, filters, searched()).sort(
      (a, b) =>
        a.rank - b.rank ||
        bySize * (a.item.facts.count - b.item.facts.count) ||
        (sort.value === "new" ? 0 : a.item.entry.name.localeCompare(b.item.entry.name)),
    );
    pictures.stop();
    grid.replaceChildren(
      ...results.map(tile),
      ...(results.length || status
        ? []
        : [
            element(
              "p",
              items.length || searchBox.value
                ? "No schematics match. Remove a filter or search for less."
                : "Nobody has shared anything yet. What you save online shows up here.",
              "muted",
            ),
          ]),
      ...(place === "community" && community?.next && !status ? [moreButton()] : []),
    );
    renderFacets(items);
    renderChosen();
  }

  function moreButton() {
    const more = element("button", "Load more", "load-more");
    more.type = "button";
    more.addEventListener("click", () => load(true));
    return more;
  }

  function searchChanged() {
    refresh();
    clearTimeout(timer);
    if (place === "community") timer = window.setTimeout(() => load(), 300);
  }

  for (const tab of tabs.querySelectorAll("button"))
    tab.addEventListener("click", () => setPlace(tab.dataset.place as typeof place));
  searchBox.addEventListener("input", searchChanged);
  searchBox.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || !results.length) return;
    event.preventDefault();
    onOpen(results[0].item.entry);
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

  // On a small screen the filters would push the results out of view.
  panel.open = !window.matchMedia("(max-width: 800px)").matches;
  grid.addEventListener("scroll", () => {
    if (visible) scrolled = grid.scrollTop;
  });
  onCatalogChange(() => {
    items = undefined;
    stale = true;
    refresh();
  });

  return {
    setVisible(next) {
      if (visible === next) return;
      visible = next;
      if (!visible) return pictures.stop();
      if (place === "community" && stale) void load();
      else refresh();
      grid.scrollTop = scrolled;
      // A phone would bring up its keyboard.
      if (window.matchMedia("(pointer: fine)").matches) searchBox.focus({ preventScroll: true });
    },
    filterBy({ group, value }) {
      clear();
      filters.set(group, new Set([value]));
      // Tags in the source panel lead to your own library first.
      setPlace("library");
      scrolled = 0;
    },
  };
}
