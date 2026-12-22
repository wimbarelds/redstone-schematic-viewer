// Loads built-in schematics from schematics/**/*.txt and merges user-saved localStorage schematics,
// grouped into tiers (component / module / build) and variant families.
import { deleteLocalSchematic, loadLocalLibrary, saveLocalSchematic } from "./local-library";
import type { DocumentNode, Tier } from "./v2/ast";
import { parseDocument } from "./v2/parser";

export const LEVELS = ["easy", "medium", "hard"] as const;
export type Level = (typeof LEVELS)[number];

export const TIERS: readonly Tier[] = ["component", "module", "build"] as const;

export const TIER_LABELS: Record<Tier, string> = {
  component: "Components",
  module: "Modules",
  build: "Builds",
};

const CATEGORY_ORDER = [
  "Clocks and timers",
  "Pulse and logic",
  "Signal transmission",
  "Item handling",
  "Shulker boxes",
  "Minecarts",
  "Utility",
  "Farms",
  "Demos",
];

export interface Entry {
  /** Unique entry key (glob path or "local:<path>"). */
  key: string;
  /** Library import path, e.g. "components/double-piston-extender/horizontal". */
  path: string;
  /** Family ID (folder path for variants, or path itself for single-variant schematics). */
  familyId: string;
  name: string;
  variant?: string;
  tier: Tier;
  tags: string[];
  /** Primary category for grouping in the picker. */
  category: string;
  complexity: Level | undefined;
  text: string;
  isLocal: boolean;
}

export interface Family {
  id: string;
  name: string;
  tier: Tier;
  tags: string[];
  category: string;
  complexity: Level | undefined;
  variants: Entry[];
  hasLocal: boolean;
}

const builtInFiles = import.meta.glob<string>("../schematics/**/*.txt", {
  query: "?raw",
  import: "default",
  eager: true,
});

const header = (text: string, name: string) =>
  text.match(new RegExp(`^\\s*${name}\\s*:\\s*(.+?)\\s*$`, "im"))?.[1];

function inferTierFromPath(libPath: string): Tier {
  const first = libPath.split("/")[0];
  if (first === "components") return "component";
  if (first === "modules") return "module";
  if (first === "builds") return "build";
  return "component";
}

function parseTier(raw: string | undefined, libPath: string): Tier {
  const lower = raw?.trim().toLowerCase();
  if (lower === "component" || lower === "module" || lower === "build") return lower;
  return inferTierFromPath(libPath);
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
  const rawTags = header(text, "tags") ?? header(text, "category") ?? "";
  const tags = rawTags
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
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
    tags,
    category: tags[0] ?? "Uncategorised",
    complexity: LEVELS.find((level) => level === header(text, "complexity")?.toLowerCase()),
    text,
    isLocal,
  };
}

const tierRank = (tier: Tier) => TIERS.indexOf(tier);
const categoryRank = (category: string) => {
  const index = CATEGORY_ORDER.indexOf(category);
  return index < 0 ? CATEGORY_ORDER.length : index;
};

export let entries: Entry[] = [];
export let families: Family[] = [];
export let categories: string[] = [];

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
        tags: [...entry.tags],
        category: entry.category,
        complexity: entry.complexity,
        variants: [],
        hasLocal: entry.isLocal,
      };
      familyMap.set(entry.familyId, fam);
    } else {
      for (const t of entry.tags) {
        if (!fam.tags.includes(t)) fam.tags.push(t);
      }
      if (entry.isLocal) fam.hasLocal = true;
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
    (a, b) =>
      tierRank(a.tier) - tierRank(b.tier) ||
      categoryRank(a.category) - categoryRank(b.category) ||
      a.name.localeCompare(b.name),
  );

  categories = [...new Set(families.flatMap((f) => (f.tags.length ? f.tags : [f.category])))].sort(
    (a, b) => categoryRank(a) - categoryRank(b) || a.localeCompare(b),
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
  const clean = path.replace(/^\/+/, "").replace(/\.txt$/i, "");
  const cached = parsedCache.get(clean);
  if (cached) return cached;
  const entry = entryByPath.get(clean);
  if (!entry) return undefined;
  const doc = parseDocument(entry.text, { isBlock });
  parsedCache.set(clean, doc);
  return doc;
}

rebuildCatalog();
