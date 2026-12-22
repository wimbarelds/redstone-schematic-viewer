// Tier tabs, search, category/complexity filters, family dropdown, and variant selector.
import {
  categories,
  families,
  LEVELS,
  onCatalogChange,
  removeFromLocalLibrary,
  TIER_LABELS,
  TIERS,
  type Entry,
  type Family,
  type Level,
} from "./catalog";
import type { Tier } from "./v2/ast";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", className = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

/** Three bars, filled according to the level, followed by its name. */
function meter(level: Level) {
  const node = element("span", "", `level ${level}`);
  const bars = element("span", "", "bars");
  bars.ariaHidden = "true";
  LEVELS.forEach((_, i) => bars.append(element("i", "", i <= LEVELS.indexOf(level) ? "on" : "")));
  node.append(bars, element("span", level));
  return node;
}

const selected = (select: HTMLSelectElement) =>
  new Set([...select.selectedOptions].map((option) => option.value));

/** The browser only says "2 selected" on a multi-select, so CSS shows this text over it instead. */
function summarise(select: HTMLSelectElement, values: Set<string>, plural: string) {
  const text = values.size > 2 ? `${values.size} ${plural}` : [...values].join(", ") || "Any";
  select.parentElement!.dataset.summary = text;
  select.title = [...values].join(", ");
}

export interface PickerHandle {
  selectEntry(path: string): void;
  getCurrentEntry(): Entry;
}

/** The family behind a path, which may name the family itself or one of its variants. */
export const familyOf = (path: string) =>
  families.find((f) => f.id === path || f.variants.some((v) => v.path === path));

/** `initialPath` is the schematic to open with, or the first one when it names none. */
export function createPicker(onPick: (entry: Entry) => void, initialPath?: string): PickerHandle {
  const tierBar = $("tiers");
  const search = $<HTMLInputElement>("search");
  const categorySelect = $<HTMLSelectElement>("categories");
  const levelSelect = $<HTMLSelectElement>("levels");
  const schematics = $<HTMLSelectElement>("schematic");
  const variantsBar = $("variants");
  const button = schematics.querySelector("button")!;

  let activeTier: Tier | "all" = "all";
  let currentFamily: Family = (initialPath && familyOf(initialPath)) || families[0];
  let currentEntry: Entry =
    currentFamily.variants.find((v) => v.path === initialPath) ?? currentFamily.variants[0];
  let matches: Family[] = families;

  // Build tier filter buttons (All / Components / Modules / Builds)
  const tierButtons = new Map<Tier | "all", HTMLButtonElement>();
  const tierChoices: Array<[Tier | "all", string]> = [
    ["all", "All"],
    ...TIERS.map((t): [Tier, string] => [t, TIER_LABELS[t]]),
  ];
  for (const [tier, label] of tierChoices) {
    const btn = element("button", label);
    btn.type = "button";
    btn.ariaPressed = String(tier === activeTier);
    btn.addEventListener("click", () => {
      activeTier = tier;
      for (const [k, b] of tierButtons) b.ariaPressed = String(k === activeTier);
      refresh();
    });
    tierButtons.set(tier, btn);
    tierBar.append(btn);
  }

  function rebuildCategoryOptions() {
    const prev = selected(categorySelect);
    categorySelect.replaceChildren();
    for (const category of categories) {
      const opt = new Option(category, category);
      opt.selected = prev.has(category);
      categorySelect.append(opt);
    }
  }

  rebuildCategoryOptions();
  for (const level of LEVELS) {
    const option = new Option(level, level);
    option.replaceChildren(meter(level));
    levelSelect.append(option);
  }

  function renderVariants() {
    const list = currentFamily.variants;
    const showLocalDelete = currentEntry.isLocal;
    variantsBar.hidden = list.length <= 1 && !showLocalDelete;
    if (variantsBar.hidden) {
      variantsBar.replaceChildren();
      return;
    }
    const items: HTMLElement[] = [];
    if (list.length > 1) {
      items.push(element("span", "Variant", "muted"));
      for (const entry of list) {
        const btn = element("button", entry.variant ?? entry.name);
        btn.type = "button";
        btn.ariaPressed = String(entry.key === currentEntry.key);
        btn.addEventListener("click", () => {
          currentEntry = entry;
          renderVariants();
          onPick(entry);
        });
        items.push(btn);
      }
    }
    if (showLocalDelete) {
      const del = element("button", "Delete local", "danger-btn");
      del.type = "button";
      del.title = `Remove "${currentEntry.path}" from browser storage`;
      del.addEventListener("click", () => {
        removeFromLocalLibrary(currentEntry.path);
      });
      items.push(del);
    }
    variantsBar.replaceChildren(...items);
  }

  function refresh() {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    const inCategory = selected(categorySelect);
    const atLevel = selected(levelSelect);
    summarise(categorySelect, inCategory, "categories");
    summarise(levelSelect, atLevel, "levels");

    matches = families.filter((fam) => {
      if (activeTier !== "all" && fam.tier !== activeTier) return false;
      const variantWords = fam.variants.map((v) => v.variant ?? "").join(" ");
      const haystack =
        `${fam.name} ${fam.tier} ${fam.tags.join(" ")} ${variantWords} ${fam.hasLocal ? "local" : ""}`.toLowerCase();
      const matchesCat =
        !inCategory.size || fam.tags.some((t) => inCategory.has(t)) || inCategory.has(fam.category);
      const matchesLevel =
        !atLevel.size || fam.variants.some((v) => atLevel.has(v.complexity ?? ""));
      return words.every((word) => haystack.includes(word)) && matchesCat && matchesLevel;
    });

    const groups = (activeTier === "all" ? TIERS : [activeTier]).flatMap((tier) => {
      const tierFamilies = matches.filter((f) => f.tier === tier);
      if (!tierFamilies.length) return [];
      const group = element("optgroup");
      group.label = TIER_LABELS[tier];
      group.append(element("legend", TIER_LABELS[tier]));
      for (const fam of tierFamilies) {
        const option = new Option(fam.name, fam.id);
        const nameSpan = element("span", fam.name, "name");
        option.replaceChildren(nameSpan);
        if (fam.hasLocal) option.append(element("span", "local", "local-pill"));
        if (fam.variants.length > 1) {
          option.append(element("span", `${fam.variants.length}`, "variant-count"));
        }
        if (fam.complexity) option.append(meter(fam.complexity));
        group.append(option);
      }
      return [group];
    });

    const shown = matches.some((f) => f.id === currentFamily.id);
    const prompt = new Option(matches.length ? "Choose a schematic" : "No schematics match", "");
    prompt.disabled = true;
    prompt.hidden = true;
    schematics.replaceChildren(button, ...(shown ? [] : [prompt]), ...groups);
    schematics.value = shown ? currentFamily.id : "";

    $("count").textContent = `${matches.length} of ${families.length} schematics`;
    $<HTMLButtonElement>("clear").disabled =
      activeTier === "all" && !words.length && !inCategory.size && !atLevel.size;
  }

  function pickFamily(familyId: string) {
    const fam = families.find((candidate) => candidate.id === familyId);
    if (!fam) return;
    currentFamily = fam;
    currentEntry = fam.variants[0];
    renderVariants();
    onPick(currentEntry);
  }

  function selectEntry(path: string) {
    const fam = familyOf(path);
    if (!fam) return;
    currentFamily = fam;
    currentEntry = fam.variants.find((v) => v.path === path) ?? fam.variants[0];
    refresh();
    renderVariants();
    onPick(currentEntry);
  }

  onCatalogChange(() => {
    rebuildCategoryOptions();
    // Re-sync currentFamily/currentEntry pointers to the rebuilt catalog objects.
    const nextFam = families.find((f) => f.id === currentFamily.id) ?? families[0];
    const nextEntry =
      nextFam.variants.find((v) => v.path === currentEntry.path) ?? nextFam.variants[0];
    const entryChanged = nextEntry.path !== currentEntry.path;
    currentFamily = nextFam;
    currentEntry = nextEntry;
    refresh();
    renderVariants();
    if (entryChanged) onPick(currentEntry);
  });

  search.addEventListener("input", refresh);
  search.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || !matches.length) return;
    pickFamily(matches[0].id);
    refresh();
  });
  categorySelect.addEventListener("change", refresh);
  levelSelect.addEventListener("change", refresh);
  schematics.addEventListener("change", () => pickFamily(schematics.value));
  $("clear").addEventListener("click", () => {
    activeTier = "all";
    for (const [k, b] of tierButtons) b.ariaPressed = String(k === "all");
    search.value = "";
    for (const option of [...categorySelect.options, ...levelSelect.options])
      option.selected = false;
    refresh();
  });

  refresh();
  renderVariants();
  onPick(currentEntry);

  return {
    selectEntry,
    getCurrentEntry: () => currentEntry,
  };
}
