// Loads built-in schematics from schematics/**/*.txt and merges user-saved localStorage schematics,
// grouped into tiers (component / build) and variant families.
import { deleteLocalSchematic, loadLocalLibrary, saveLocalSchematic } from "./local-library";
import { ATTRIBUTES, readAttribute, readTags, type Attribute, type Attributes } from "./tags";
import type { DocumentNode, Tier } from "./v2/ast";
import { parseDocument } from "./v2/parser";

export const TIERS: readonly Tier[] = ["component", "build"] as const;

export const TIER_LABELS: Record<Tier, string> = {
  component: "Components",
  build: "Builds",
};

export interface Entry {
  /** Unique entry key (glob path or "local:<path>"). */
  key: string;
  /** Library import path, e.g. "components/shulker-loader/standard". */
  path: string;
  /** Family ID (folder path for variants, or path itself for single-variant schematics). */
  familyId: string;
  name: string;
  variant?: string;
  tier: Tier;
  tags: string[];
  attributes: Attributes;
  text: string;
  isLocal: boolean;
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
  return libPath.startsWith("builds/") ? "build" : "component";
}

function toLibPath(globKey: string): string {
  return globKey.replace(/^\.\.\/schematics\//, "").replace(/\.txt$/i, "");
}

function titleCase(slug: string): string {
  return slug.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function buildEntry(key: string, path: string, text: string, isLocal: boolean): Entry {
  const segments = path.split("/");
  const hasVariantFolder = segments.length >= 3;
  const familyId = hasVariantFolder ? segments.slice(0, -1).join("/") : path;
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
    key,
    path,
    familyId,
    name,
    variant,
    tier,
    tags: readTags(header(text, "tags") ?? ""),
    attributes,
    text,
    isLocal,
  };
}

const tierRank = (tier: Tier) => TIERS.indexOf(tier);
export let entries: Entry[] = [];
export let families: Family[] = [];

const entryByPath = new Map<string, Entry>();
const parsedCache = new Map<string, DocumentNode>();
const listeners = new Set<() => void>();

export function rebuildCatalog() {
  const merged = new Map<string, Entry>();
  for (const [globKey, text] of Object.entries(builtInFiles).sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const path = toLibPath(globKey);
    merged.set(path, buildEntry(globKey, path, text, false));
  }
  const localMap = loadLocalLibrary();
  for (const [path, text] of Object.entries(localMap).sort(([a], [b]) => a.localeCompare(b))) {
    merged.set(path, buildEntry(`local:${path}`, path, text, true));
  }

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
      return aStd - bStd || (a.variant ?? "").localeCompare(b.variant ?? "");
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
  parsedCache.clear();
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

/** Where a path leads now: what was in `modules/` has moved to `components/`. */
export function currentPath(path: string): string {
  const moved = path.replace(/^modules\//, "components/");
  return !entryByPath.has(path) && entryByPath.has(moved) ? moved : path;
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

export function removeFromLocalLibrary(path: string): boolean {
  const removed = deleteLocalSchematic(path);
  if (removed) notifyCatalogChange();
  return removed;
}

export function resolveLibraryDocument(
  path: string,
  isBlock: (id: string) => boolean,
): DocumentNode | undefined {
  const clean = currentPath(path.replace(/^\/+/, "").replace(/\.txt$/i, ""));
  const cached = parsedCache.get(clean);
  if (cached) return cached;
  const entry = entryByPath.get(clean);
  if (!entry) return undefined;
  const doc = parseDocument(entry.text, { isBlock });
  parsedCache.set(clean, doc);
  return doc;
}

rebuildCatalog();
