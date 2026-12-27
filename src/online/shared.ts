// What the app and the server (in `server/`) have to agree on.

export const PROVIDERS = ["discord", "github", "dev"] as const;
/** "dev" makes test accounts, and is only there when the server runs on your own computer. */
export type Provider = (typeof PROVIDERS)[number];

export interface User {
  /** Unique, and part of links: "etho" in `@etho/components/clock`. */
  handle: string;
  name: string;
}

/** Schematic texts by library path. */
export type Texts = Record<string, string>;

export interface Library {
  user: User;
  /** What you made. */
  own: Texts;
  /** Copies of what others made, by their full path. */
  added: Texts;
}

export interface Shared {
  /** The full path, such as "@etho/components/clock". */
  path: string;
  /** The name of who saved it. */
  by: string;
  text: string;
}

export interface SharedPage {
  items: Shared[];
  /** Schematics that are used by the items, and the variants of one that was asked for by its path. */
  parts: Shared[];
  /** Where the next page starts, if there is one. */
  next?: string;
}

/** Where the dev server takes in schematics to write to their files. */
export const SAVE_TO_FILE = "/__schematics";

/** Where the dev server passes requests on to the server. */
export const ONLINE_PROXY = "/__online";

export const MAX_TEXT = 64 * 1024;
export const MAX_SAVED = 500;

const PATH = /^(?:components|builds)(?:\/[a-zA-Z0-9_-]{1,60}){1,2}$/;
export const isPath = (path: string) => PATH.test(path);

/** Splits "@etho/components/clock" into who made it and their own path for it. */
export function splitPath(full: string): { handle: string; path: string } | undefined {
  const [, handle, path] = full.match(/^@([a-z0-9-]+)\/(.+)$/) ?? [];
  return handle && isPath(path) ? { handle, path } : undefined;
}

// Any quoted path, as `insert` can name one without importing it.
const QUOTED = /(["'])((?:@[a-z0-9-]+\/)?(?:components|builds)(?:\/[a-zA-Z0-9_-]+){1,2})\1/g;

/** The library paths that a schematic may use. */
export const usedPaths = (text: string) => [
  ...new Set([...text.matchAll(QUOTED)].map(([, , path]) => path)),
];

export const replacePaths = (text: string, replace: (path: string) => string) =>
  text.replace(QUOTED, (_, quote: string, path: string) => quote + replace(path) + quote);
