// The page for finding a schematic: a search box, filters made from the library, and pictures.
import { setTip } from "../ui/tips";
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
  entries,
  families,
  inLibrary,
  isShipped,
  linkPath,
  onCatalogChange,
  savedTexts,
  TIER_LABELS,
  TIERS,
  type Entry,
} from "../library/catalog";
import { exportZip } from "../library/local-library";
import { element } from "../ui/elements";
import { materialName } from "../minecraft/materials";
import { account, isOnline } from "../online/account";
import { schematicAddress } from "../ui/route";
import { createTabs } from "../ui/tabs";
import { createCommunity, LOADING } from "./community";
import { createLazyPictures, type Previews } from "../scene/previews";
import {
  ATTRIBUTES,
  attributeLabel,
  attributeTitle,
  LAYOUTS,
  type Attribute,
} from "../language/tags";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const isAttribute = (group: string): group is Attribute =>
  (ATTRIBUTES as readonly string[]).includes(group);

function labelOf(group: string, value: string) {
  if (group === "type") return TIER_LABELS[value as keyof typeof TIER_LABELS];
  if (group === "feature") return FEATURES[value as keyof typeof FEATURES];
  if (group === "block") return materialName(value);
  return isAttribute(group) ? attributeLabel(group, value) : value;
}

/** Where to look: what comes with the app, what everyone shares, or what you saved or added yourself. */
type Place = "curated" | "community" | "own";

const isOwn = ({ origin }: Entry) => origin !== "shipped";

/** How long to read schematics before the page gets a chance to respond, in milliseconds. */
const READ_TIME = 8;

export interface Browser {
  /** Reads the library while there is nothing else to do, so that the page opens at once. */
  prepare(): void;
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
  const exportButton = $("export-zip");
  exportButton.addEventListener("click", () => exportZip(savedTexts()));

  const tabs = $("browse-tabs");
  // Not eager, as the server has to be asked for what is shared.
  const markTab = createTabs<Place>(tabs, $("browse-results"), setPlace, { eager: false });

  /** What there is to find, or nothing as long as that is being read. */
  let items: Item[] | undefined;
  /** Whether the schematics have changed since `items` was made. */
  let outdated = true;
  let reader = 0;
  /** Without an item for one that cannot be read. */
  const itemCache = new WeakMap<Entry, Item | undefined>();
  let place: Place = "curated";
  let visible = false;
  /** How far the results were scrolled when the page was left. */
  let scrolled = 0;
  let results: Result[] = [];
  const filters: Filters = new Map();

  const query = () => searchBox.value.trim();
  const community = createCommunity((found) => {
    if (found === "other") items = undefined;
    if (found) outdated = true;
    refresh();
  });
  /** What the tab says instead of its number of results, and whether the server did the searching. */
  const status = () => (place === "community" ? community.status : "");
  const searched = () => place === "community" && community.covers(query());

  /** Offers only the places where there is something to look for. */
  function renderTabs() {
    const own = entries.some(isOwn);
    if (place === "own" && !own) setPlace("curated");
    for (const tab of tabs.querySelectorAll("button")) {
      if (tab.dataset.tab === "community") tab.hidden = !isOnline;
      if (tab.dataset.tab === "own") tab.hidden = !own;
    }
    tabs.hidden = !isOnline && !own;
  }

  function setPlace(next: Place) {
    community.stop();
    place = next;
    // When something was saved is only known of what is shared.
    const newest = sort.querySelector<HTMLOptionElement>('[value="new"]')!;
    newest.hidden = place !== "community";
    if (sort.value === (newest.hidden ? "new" : "large"))
      sort.value = newest.hidden ? "large" : "new";
    markTab(place);
    exportButton.hidden = place !== "own";
    items = undefined;
    outdated = true;
    if (place === "community") community.load(query());
    else refresh();
  }

  function readItem(entry: Entry): Item | undefined {
    try {
      return makeItem(entry, previews.factsOf(entry));
    } catch (error) {
      // One that cannot be read should not take the others down.
      console.error(entry.path, error);
      return undefined;
    }
  }

  /** Reads schematics for a moment. Tells whether that was enough for `items` to be up to date. */
  function readSome(): boolean {
    const from =
      place === "community"
        ? community.entries
        : // In the order of each family, so that its standard variant comes first.
          families
            .flatMap(({ variants }) => variants)
            // Your own version of one that comes with the app is in both.
            .filter((entry) => (place === "own" ? isOwn(entry) : isShipped(entry.path)));
    const start = performance.now();
    for (const entry of from) {
      if (itemCache.has(entry)) continue;
      if (performance.now() - start > READ_TIME) return false;
      itemCache.set(entry, readItem(entry));
    }
    items = from.flatMap((entry) => itemCache.get(entry) ?? []);
    outdated = false;
    return true;
  }

  /** Goes on reading once the page has had time for other things. */
  function readOn() {
    const mine = ++reader;
    const next = () => {
      if (mine !== reader || !outdated) return;
      if (!readSome()) return readOn();
      if (!visible) return;
      render();
      grid.scrollTop = scrolled;
    };
    // Safari has no idle callbacks.
    if (visible || !("requestIdleCallback" in window)) setTimeout(next);
    else requestIdleCallback(next, { timeout: 500 });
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
        section.append(element("h2", title, "small-title"), list);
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

  /** Always the same element, as a screen reader only tells what changes in one that it knows. */
  const count = element("span", "", "muted");
  count.role = "status";
  chosen.append(count);

  function renderChosen() {
    const usedChip = [...chosen.querySelectorAll(".chip")].indexOf(document.activeElement!);
    const chips = [...filters].flatMap(([group, values]) =>
      [...values].map((value) => {
        const chip = element("button", `${labelOf(group, value)} ✕`, "chip");
        chip.type = "button";
        setTip(chip, "Remove this filter");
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
    const text = `${results.length} of ${total}${place === "community" && community.hasMore ? "+" : ""} schematics`;
    const shownText = status() || (items ? text : LOADING);
    if (count.textContent !== shownText) count.textContent = shownText;
    while (count.nextSibling) count.nextSibling.remove();
    chosen.append(...chips, ...(chips.length || searchBox.value ? [reset] : []));
    // The chips are made anew, so put the focus on the one that took the place of the one that was used.
    if (usedChip >= 0) (chips[Math.min(usedChip, chips.length - 1)] ?? searchBox).focus();
  }

  /** What a result opens: what you share yourself is the one in your library, as its link leads there too. */
  function toOpen(entry: Entry): Entry {
    const own = place === "community" ? inLibrary(entry.path) : undefined;
    return own && isOwn(own) && !own.path.startsWith("@") ? own : entry;
  }

  function tile({ item: { entry, facts } }: Result) {
    const link = element("a", "", "tile");
    // One that only this browser has can still be opened in another tab of it.
    link.href = schematicAddress(linkPath(entry) ?? entry.path);
    if (toOpen(entry).key === shown()?.key) {
      link.classList.add("selected");
      link.ariaCurrent = "true";
    }
    const box = element("div", "", "tile-picture");
    pictures.add(box, () => previews.thumbnail(entry));

    const variants = items!.filter((item) => item.entry.familyId === entry.familyId).length;
    const details = element("span", "", "browse-tile-details");
    for (const category of entry.attributes.category ?? [])
      details.append(element("span", attributeLabel("category", category)));
    details.append(element("span", facts.size.join("×"), "muted"));
    if (variants > 1) details.append(element("span", `${variants} variants`, "pill count"));
    if (entry.by) details.append(element("span", `by ${entry.by}`));
    if (place === "community" && inLibrary(entry.path))
      details.append(element("span", "in your library", "pill"));
    if (entry.origin === "browser" && account())
      details.append(element("span", "only in this browser", "pill"));
    link.append(
      box,
      element("span", entry.name, "tile-name"),
      details,
      element("span", entry.tags.map((tag) => `#${tag}`).join("  "), "tile-sub"),
    );
    link.addEventListener("click", (event) => {
      // These open a new tab or window, or download, as for any link.
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      onOpen(toOpen(entry));
    });
    return link;
  }

  function refresh() {
    if (!visible) return;
    if (outdated && !readSome()) readOn();
    render();
  }

  function render() {
    const all = items ?? [];
    const bySize = { small: 1, large: -1 }[sort.value] ?? 0;
    results = search(all, searchBox.value, filters, searched()).sort(
      (a, b) =>
        a.rank - b.rank ||
        bySize * (a.item.facts.count - b.item.facts.count) ||
        (sort.value === "new" ? 0 : a.item.entry.name.localeCompare(b.item.entry.name)),
    );
    pictures.stop();
    grid.replaceChildren(
      ...results.map(tile),
      ...(results.length || status() || !items
        ? []
        : [
            element(
              "p",
              all.length || searchBox.value
                ? "No schematics match. Remove a filter or search for less."
                : "Nobody has shared anything yet. What you save online shows up here.",
              "muted",
            ),
          ]),
      // Not while the search is about to start over.
      ...(searched() && community.hasMore && !status() ? [moreButton()] : []),
    );
    $("browse-loader").hidden =
      results.length > 0 || (status() ? status() !== LOADING : items !== undefined);
    renderFacets(all);
    renderChosen();
  }

  function moreButton() {
    const more = element("button", "Load more", "load-more");
    more.type = "button";
    more.addEventListener("click", community.loadMore);
    return more;
  }

  function searchChanged() {
    refresh();
    if (place === "community") community.loadSoon(query());
  }

  searchBox.addEventListener("input", searchChanged);
  searchBox.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || !results.length) return;
    event.preventDefault();
    onOpen(toOpen(results[0].item.entry));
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
  const narrow = window.matchMedia("(max-width: 800px)");
  const foldFilters = () => (panel.open = !narrow.matches);
  narrow.addEventListener("change", foldFilters);
  foldFilters();
  grid.addEventListener("scroll", () => {
    if (visible && items) scrolled = grid.scrollTop;
  });
  renderTabs();
  onCatalogChange(() => {
    outdated = true;
    community.markStale();
    renderTabs();
    if (!visible) readOn();
    else if (place === "community") community.load(query());
    else refresh();
  });

  return {
    prepare() {
      if (outdated && !visible) readOn();
    },
    setVisible(next) {
      if (visible === next) return;
      visible = next;
      if (!visible) return pictures.stop();
      if (place === "community" && community.stale) community.load(query());
      else refresh();
      grid.scrollTop = scrolled;
      // A phone would bring up its keyboard.
      if (window.matchMedia("(pointer: fine)").matches) searchBox.focus({ preventScroll: true });
    },
    filterBy({ group, value }) {
      clear();
      filters.set(group, new Set([value]));
      // More of the same is most likely to be where the schematic on show is from.
      const from = shown();
      setPlace(
        !from || isShipped(from.path)
          ? "curated"
          : from.origin === "community"
            ? "community"
            : "own",
      );
      scrolled = 0;
    },
  };
}
