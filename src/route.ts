// Hash routes: `#/`, `#/browse` and `#/compose` pick the view, and `#/<library path>` links to a schematic: one
// that ships with the app, or `@handle/…` for what people share. Hashes, because GitHub Pages cannot serve real paths for a single page.

export type Page = "viewer" | "browse" | "compose";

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
  if (rest === "browse" || rest === "compose") return { view: rest };
  return rest ? { view: "viewer", path: rest } : { view: "viewer" };
}

/** The link to a schematic. Without a path of its own it gets the plain viewer. */
export const schematicHash = (path?: string) => (path ? `#/${encodeURI(path)}` : "#/");
