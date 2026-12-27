// The library: the schematics that come with the app, those of your account and those saved in this
// browser, grouped into tiers (component / build) and variant families. Schematics that others share
// are kept apart from it, until you add them.
import { deleteLocalSchematic, loadLocalLibrary, saveLocalSchematic } from "./local-library";
import { account, onAccountChange } from "./online/account";
import { SAVE_TO_FILE, usedPaths, type SharedPage } from "./online/shared";
import { ATTRIBUTES, readAttribute, readTags, type Attribute, type Attributes } from "./tags";
import type { DocumentNode, Tier } from "./v2/ast";
import { parseDocument } from "./v2/parser";

export const TIERS: readonly Tier[] = ["component", "build"] as const;

export const TIER_LABELS: Record<Tier, string> = {
  component: "Components",
  build: "Builds",
};

/** Where a schematic is: shipped with the app, or saved in one of the other places. */
export type Origin = "shipped" | "online" | "browser" | "community";

export interface Entry {
  /** Unique entry key: the origin and the path. */
  key: string;
  /**
   * Library import path, e.g. "components/shulker-loader/standard". What others made has their
   * handle in front, as in "@etho/components/clock".
   */
  path: string;
  /** Family ID (folder path for variants, or path itself for single-variant schematics). */
  familyId: string;
  name: string;
  variant?: string;
  tier: Tier;
  tags: string[];
  attributes: Attributes;
  text: string;
  origin: Origin;
  /** Who shared it, if that was not you. */
  by?: string;
}

export interface Family {
  id: string;
  name: string;
  tier: Tier;
  variants: Entry[];
}

const builtInFiles = import.meta.glob<string>("../schematics/**/*.txt", {
  query: "?raw",
  import: "default",
  eager: true,
});

const header = (text: string, name: string) =>
  text.match(new RegExp(`^\\s*${name}\\s*:\\s*(.+?)\\s*$`, "im"))?.[1];

function parseTier(raw: string | undefined, libPath: string): Tier {
  const lower = raw?.toLowerCase();
  if (lower === "component" || lower === "build") return lower;
  // Modules were a tier between the two, which schematics saved back then can still have.
  if (lower === "module") return "component";
  return /^(?:@[^/]+\/)?builds\//.test(libPath) ? "build" : "component";
}

function toLibPath(globKey: string): string {
  return globKey.replace(/^\.\.\/schematics\//, "").replace(/\.txt$/i, "");
}

function titleCase(slug: string): string {
  return slug.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function buildEntry(origin: Origin, path: string, text: string, by?: string): Entry {
  const segments = path.replace(/^@[^/]+\//, "").split("/");
  const hasVariantFolder = segments.length >= 3;
  const familyId = hasVariantFolder ? path.slice(0, path.lastIndexOf("/")) : path;
  const tier = parseTier(header(text, "tier"), path);
  const attributes: Attributes = {};
  for (const name of ATTRIBUTES) {
    const line = header(text, name);
    if (line) attributes[name] = readAttribute(name, line);
  }
  const variantHeader = header(text, "variant")?.trim();
  const variant = variantHeader || (hasVariantFolder ? titleCase(segments.at(-1)!) : undefined);
  const name =
    text.match(/^#\s*(.+)/)?.[1].trim() ??
    titleCase(segments[hasVariantFolder ? segments.length - 2 : segments.length - 1]);
  return {
    key: `${origin}:${path}`,
    path,
    familyId,
    name,
    variant,
    tier,
    tags: readTags(header(text, "tags") ?? ""),
    attributes,
    text,
    origin,
    by: by ?? path.match(/^@[^/]+/)?.[0],
  };
}

const tierRank = (tier: Tier) => TIERS.indexOf(tier);
export let entries: Entry[] = [];
export let families: Family[] = [];

const entryByPath = new Map<string, Entry>();
const community = new Map<string, Entry>();
let parsedCache = new WeakMap<Entry, DocumentNode>();
const listeners = new Set<() => void>();

export function rebuildCatalog() {
  const merged = new Map<string, Entry>();
  for (const [globKey, text] of Object.entries(builtInFiles).sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const path = toLibPath(globKey);
    merged.set(path, buildEntry("shipped", path, text));
  }
  const saved = account();
  for (const [path, text] of Object.entries({ ...saved?.own, ...saved?.added }))
    merged.set(path, buildEntry("online", path, text));
  // Last, as it is what you are working on here.
  for (const [path, text] of Object.entries(loadLocalLibrary()))
    merged.set(path, buildEntry("browser", path, text));

  entries = [...merged.values()].sort((a, b) => a.path.localeCompare(b.path));

  const familyMap = new Map<string, Family>();
  for (const entry of entries) {
    let fam = familyMap.get(entry.familyId);
    if (!fam) {
      fam = {
        id: entry.familyId,
        name: entry.name,
        tier: entry.tier,
        variants: [],
      };
      familyMap.set(entry.familyId, fam);
    }
    fam.variants.push(entry);
  }

  for (const fam of familyMap.values()) {
    fam.variants.sort((a, b) => {
      const aStd = a.variant?.toLowerCase() === "standard" ? 0 : 1;
      const bStd = b.variant?.toLowerCase() === "standard" ? 0 : 1;
      // Numbers in order, so that "9 wide" comes before "11 wide".
      return (
        aStd - bStd ||
        (a.variant ?? "").localeCompare(b.variant ?? "", undefined, { numeric: true })
      );
    });
  }

  families = [...familyMap.values()].sort(
    (a, b) => tierRank(a.tier) - tierRank(b.tier) || a.name.localeCompare(b.name),
  );

  entryByPath.clear();
  for (const entry of entries) entryByPath.set(entry.path, entry);
  for (const fam of families) {
    if (!entryByPath.has(fam.id) && fam.variants.length > 0) {
      entryByPath.set(fam.id, fam.variants[0]);
    }
  }
  parsedCache = new WeakMap();
}

/** Every tag in the library, or every value of an attribute, the most common first. */
export function labelsInUse(name: "tags" | Attribute): string[] {
  const counts = new Map<string, number>();
  for (const { tags, attributes } of entries)
    for (const label of name === "tags" ? tags : (attributes[name] ?? []))
      counts.set(label, (counts.get(label) ?? 0) + 1);
  return [...counts]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([label]) => label);
}

/**
 * Where a path leads now: what was in `modules/` has moved to `components/`, and your own schematics
 * have your handle in front in links.
 */
export function currentPath(path: string): string {
  if (entryByPath.has(path)) return path;
  const mine = `@${account()?.user.handle}/`;
  if (path.startsWith(mine)) return path.slice(mine.length);
  const moved = path.replace(/^modules\//, "components/");
  return entryByPath.has(moved) ? moved : path;
}

/** The path of a schematic in links, which work for everyone. What only this browser has gets none. */
export function linkPath({ origin, path }: Entry): string | undefined {
  if (origin === "shipped" || path.startsWith("@")) return path;
  return origin === "online" ? `@${account()?.user.handle}/${path}` : undefined;
}

export const isShipped = (path: string) => `../schematics/${path}.txt` in builtInFiles;

/** Finds an entry of the library, or else one that others share and that has been loaded. */
export const findEntry = (path: string) =>
  entryByPath.get(currentPath(path)) ?? community.get(path);

/** Takes in what others share, and returns the entries for the items of the page. */
export function addCommunity({ items, parts }: SharedPage): Entry[] {
  const take = ({ path, text, by }: SharedPage["items"][number]) => {
    const known = community.get(path);
    if (known?.text === text && known.by === by) return known;
    const entry = buildEntry("community", path, text, by);
    community.set(path, entry);
    return entry;
  };
  parts.forEach(take);
  return items.map(take);
}

export function onCatalogChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notifyCatalogChange() {
  rebuildCatalog();
  for (const listener of listeners) listener();
}

export function saveToLocalLibrary(path: string, text: string): Entry {
  const clean = saveLocalSchematic(path, text);
  notifyCatalogChange();
  return entryByPath.get(clean)!;
}

/** Writes a schematic that comes with the app to its file, which only the dev server can do. */
export async function saveToFile(path: string, text: string) {
  const answer = await fetch(`${SAVE_TO_FILE}/${path}`, { method: "PUT", body: text });
  if (!answer.ok) throw new Error(`Not saved: ${(await answer.text()) || answer.statusText}`);
  builtInFiles[`../schematics/${path}.txt`] = text;
  notifyCatalogChange();
}

/** Adds a copy of what someone shares to this browser, along with the parts it uses. */
export function addToLocalLibrary(entry: Entry) {
  const copy = ({ path, text }: Entry) => {
    copied.add(path);
    saveLocalSchematic(path, text);
    for (const part of usedPaths(text)) {
      const used = community.get(part);
      if (used && !copied.has(part)) copy(used);
    }
  };
  const copied = new Set<string>();
  copy(entry);
  notifyCatalogChange();
}

/** The copy in the library of what someone shares, or the original if you made it. */
export const inLibrary = (path: string) => entryByPath.get(currentPath(path));

/** Everything in the library that does not come with the app. */
export const savedTexts = () =>
  Object.fromEntries(entries.filter((e) => e.origin !== "shipped").map((e) => [e.path, e.text]));

export function removeFromLocalLibrary(path: string): boolean {
  const removed = deleteLocalSchematic(path);
  if (removed) notifyCatalogChange();
  return removed;
}

export function documentOf(entry: Entry, isBlock: (id: string) => boolean): DocumentNode {
  let doc = parsedCache.get(entry);
  if (!doc) parsedCache.set(entry, (doc = parseDocument(entry.text, { isBlock })));
  return doc;
}

export function resolveLibraryDocument(
  path: string,
  isBlock: (id: string) => boolean,
): DocumentNode | undefined {
  const entry = findEntry(path.replace(/^\/+/, "").replace(/\.txt$/i, ""));
  return entry && documentOf(entry, isBlock);
}

onAccountChange(notifyCatalogChange);

rebuildCatalog();
