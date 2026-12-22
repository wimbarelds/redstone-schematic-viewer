// Hash routes: `#/` and `#/compose` pick the view, and `#/<library path>` links to a schematic that
// ships with the app. Hashes, because GitHub Pages cannot serve real paths for a single page.

export type Page = "viewer" | "compose";

export interface Route {
  view: Page;
  /** The library path asked for, such as "components/torch-clock". */
  path?: string;
}

export function parseRoute(hash: string): Route {
  let rest = hash.replace(/^#\/?/, "").replace(/\/+$/, "");
  try {
    rest = decodeURIComponent(rest);
  } catch {
    // A mangled escape: look the text up as written, and report it as unknown.
  }
  if (rest === "compose") return { view: "compose" };
  return rest ? { view: "viewer", path: rest } : { view: "viewer" };
}

/** The link to a schematic. Browser-saved ones exist only here, so they get the plain viewer. */
export function schematicHash(entry: { path: string; isLocal: boolean }): string {
  return entry.isLocal ? "#/" : `#/${encodeURI(entry.path)}`;
}
