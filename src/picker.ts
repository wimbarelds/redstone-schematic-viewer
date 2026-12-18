// Search, category and complexity filters, and the schematic list grouped by category.
import { categories, entries, LEVELS, type Entry, type Level } from "./catalog";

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

export function createPicker(onPick: (entry: Entry) => void) {
  const search = $<HTMLInputElement>("search");
  const categorySelect = $<HTMLSelectElement>("categories");
  const levelSelect = $<HTMLSelectElement>("levels");
  const schematics = $<HTMLSelectElement>("schematic");
  const button = schematics.querySelector("button")!;
  let current = entries[0];
  let matches = entries;

  for (const category of categories) categorySelect.append(new Option(category, category));
  for (const level of LEVELS) {
    const option = new Option(level, level);
    option.replaceChildren(meter(level));
    levelSelect.append(option);
  }

  function refresh() {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    const inCategory = selected(categorySelect);
    const atLevel = selected(levelSelect);
    summarise(categorySelect, inCategory, "categories");
    summarise(levelSelect, atLevel, "levels");
    // Within a filter the choices are "or" (none means any); between filters they are "and".
    matches = entries.filter((entry) => {
      const haystack = `${entry.name} ${entry.category}`.toLowerCase();
      return (
        words.every((word) => haystack.includes(word)) &&
        (!inCategory.size || inCategory.has(entry.category)) &&
        (!atLevel.size || atLevel.has(entry.complexity ?? ""))
      );
    });

    const groups = categories.flatMap((category) => {
      const members = matches.filter((entry) => entry.category === category);
      if (!members.length) return [];
      const group = element("optgroup");
      group.label = category;
      group.append(element("legend", category));
      for (const entry of members) {
        const option = new Option(entry.name, entry.key);
        option.replaceChildren(element("span", entry.name, "name"));
        if (entry.complexity) option.append(meter(entry.complexity));
        group.append(option);
      }
      return [group];
    });

    // Filtering never replaces the loaded schematic; if it is filtered out, ask for a choice.
    const shown = matches.includes(current);
    const prompt = new Option(matches.length ? "Choose a schematic" : "No schematics match", "");
    prompt.disabled = true;
    prompt.hidden = true;
    schematics.replaceChildren(button, ...(shown ? [] : [prompt]), ...groups);
    schematics.value = shown ? current.key : "";

    $("count").textContent = `${matches.length} of ${entries.length} schematics`;
    $<HTMLButtonElement>("clear").disabled = !words.length && !inCategory.size && !atLevel.size;
  }

  function pick(key: string) {
    const entry = entries.find((candidate) => candidate.key === key);
    if (!entry) return;
    current = entry;
    onPick(entry);
  }

  search.addEventListener("input", refresh);
  search.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || !matches.length) return;
    pick(matches[0].key);
    refresh();
  });
  categorySelect.addEventListener("change", refresh);
  levelSelect.addEventListener("change", refresh);
  schematics.addEventListener("change", () => pick(schematics.value));
  $("clear").addEventListener("click", () => {
    search.value = "";
    for (const option of [...categorySelect.options, ...levelSelect.options])
      option.selected = false;
    refresh();
  });

  refresh();
  onPick(current);
}
