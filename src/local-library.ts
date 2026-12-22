// Browser localStorage persistence for user-created schematics, plus ZIP archive export.
import { createZip } from "./zip";

const STORAGE_KEY = "rsv-local-library-v1";

function getStorage(): Storage | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

export function loadLocalLibrary(): Record<string, string> {
  const storage = getStorage();
  if (!storage) return {};
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "string") out[normalizeLibPath(k)] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function writeLocalLibrary(map: Record<string, string>) {
  const storage = getStorage();
  if (!storage) return;
  storage.setItem(STORAGE_KEY, JSON.stringify(map));
}

export function normalizeLibPath(raw: string): string {
  return raw
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .replace(/\.txt$/i, "")
    .replace(/[^a-zA-Z0-9/_-]+/g, "-")
    .replace(/\/+/g, "/");
}

export function saveLocalSchematic(path: string, text: string): string {
  const clean = normalizeLibPath(path);
  const map = loadLocalLibrary();
  map[clean] = text;
  writeLocalLibrary(map);
  return clean;
}

export function deleteLocalSchematic(path: string): boolean {
  const clean = normalizeLibPath(path);
  const map = loadLocalLibrary();
  if (!(clean in map)) return false;
  delete map[clean];
  writeLocalLibrary(map);
  return true;
}

export function localSchematicCount(): number {
  return Object.keys(loadLocalLibrary()).length;
}

/** Suggests a clean library path like `builds/froglight-farm` from schematic headers. */
export function inferSavePath(text: string): string {
  const tierMatch = text.match(/^\s*tier\s*:\s*(\S+)/im)?.[1]?.toLowerCase();
  const folder =
    tierMatch === "component" ? "components" : tierMatch === "module" ? "modules" : "builds";
  const title = text.match(/^#\s*(.+)/)?.[1]?.trim() ?? "untitled";
  const slug =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "untitled";
  const variant = text
    .match(/^\s*variant\s*:\s*(.+)/im)?.[1]
    ?.trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return variant ? `${folder}/${slug}/${variant}` : `${folder}/${slug}`;
}

/** Downloads a `.zip` archive containing every schematic saved in localStorage under its folder path. */
export function exportLocalLibraryZip(): boolean {
  const map = loadLocalLibrary();
  const entries = Object.entries(map)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, content]) => ({ path: `${path}.txt`, content }));
  if (entries.length === 0) return false;
  const bytes = createZip(entries);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: "application/zip" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "redstone-schematics-local.zip";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
