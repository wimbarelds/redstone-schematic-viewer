// Searching and filtering the library. Filters are made from whatever the schematics have, by group:
// "type", "tag", "block", "feature", and one for each attribute.
import type { Entry } from "../library/catalog";
import { materialName } from "../minecraft/materials";
import { ATTRIBUTES } from "../language/tags";

export interface Facts {
  size: [number, number, number];
  /** How many items it takes to build. */
  count: number;
  blockIds: string[];
  adjustable: boolean;
}

export interface Item {
  entry: Entry;
  facts: Facts;
  facets: Map<string, Set<string>>;
  name: string;
  /** Everything written about it, and the same with the blocks it uses. */
  text: string;
  fullText: string;
}

export type Filters = Map<string, Set<string>>;

export const FEATURES = {
  adjustable: "Adjustable",
  narrow: "1 block wide",
  mine: "Made by you",
  added: "Added from others",
};

/** A schematic has one type, category and so on, so choosing two of those means either of them. */
const anyOf = (group: string) => !["tag", "block", "feature"].includes(group);

export function makeItem(entry: Entry, facts: Facts): Item {
  const [width, , depth] = facts.size;
  const features: string[] = [];
  if (facts.adjustable) features.push("adjustable");
  if (Math.min(width, depth) === 1) features.push("narrow");
  if (entry.origin === "online" || entry.origin === "browser")
    features.push(entry.path.startsWith("@") ? "added" : "mine");
  const facets = new Map<string, Set<string>>([
    ["type", new Set([entry.tier])],
    ["tag", new Set(entry.tags)],
    ["block", new Set(facts.blockIds)],
    ["feature", new Set(features)],
  ]);
  for (const name of ATTRIBUTES) facets.set(name, new Set(entry.attributes[name]));

  const attributes = Object.values(entry.attributes).flat();
  const name = `${entry.name} ${entry.variant ?? ""}`.toLowerCase();
  const text = [name, entry.path, entry.by, entry.tier, ...entry.tags, ...attributes]
    .join(" ")
    .toLowerCase();
  const blocks = facts.blockIds.map((id) => `${id} ${materialName(id)}`).join(" ");
  return { entry, facts, facets, name, text, fullText: `${text} ${blocks.toLowerCase()}` };
}

function passes({ facets }: Item, filters: Filters, except?: string) {
  for (const [group, wanted] of filters) {
    if (group === except || !wanted.size) continue;
    const has = facets.get(group);
    const holds = (value: string) => has?.has(value) ?? false;
    if (!(anyOf(group) ? [...wanted].some(holds) : [...wanted].every(holds))) return false;
  }
  return true;
}

/** 0 when the name has all of the words, 1 for the tags and such, 2 for the blocks used, or -1. */
function rank(item: Item, words: string[]) {
  return [item.name, item.text, item.fullText].findIndex((text) =>
    words.every((word) => text.includes(word)),
  );
}

export interface Result {
  item: Item;
  rank: number;
}

/**
 * One result for each family: its best matching variant. With `loose`, those without the words are
 * kept too, at the end.
 */
export function search(items: Item[], query: string, filters: Filters, loose = false): Result[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const best = new Map<string, Result>();
  for (const item of items) {
    if (!passes(item, filters)) continue;
    let found = rank(item, words);
    if (found < 0 && loose) found = 3;
    const previous = best.get(item.entry.familyId);
    if (found >= 0 && (!previous || found < previous.rank))
      best.set(item.entry.familyId, { item, rank: found });
  }
  return [...best.values()];
}

/** The values to offer in a group, with how many results each would give. The most common come first. */
export function facetCounts(
  items: Item[],
  query: string,
  filters: Filters,
  group: string,
): Array<[value: string, count: number]> {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const families = new Map<string, Set<string>>();
  for (const item of items) {
    if (!passes(item, filters, anyOf(group) ? group : undefined) || rank(item, words) < 0) continue;
    for (const value of item.facets.get(group) ?? []) {
      const seen = families.get(value) ?? new Set();
      families.set(value, seen.add(item.entry.familyId));
    }
  }
  // Keep what is already chosen in view, so it can be taken away again.
  for (const value of filters.get(group) ?? [])
    if (!families.has(value)) families.set(value, new Set());
  return [...families]
    .map(([value, { size }]): [string, number] => [value, size])
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}
