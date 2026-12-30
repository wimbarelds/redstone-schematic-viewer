// The addresses of the app: `/browse`, `/viewer`, `/help/<topic>#<detail>`, and the library path of a schematic
// that comes with the app, such as `/builds/mob-farm`. The build makes an HTML file for each of those, as GitHub Pages only has files: see scripts/pages.ts. What people share is not known then, and goes after a
// question mark, which the site leaves to the app: `/community?s=@handle/builds/clock`.
//
// `?mode=build` or `?mode=source` picks how to work on the schematic, for this visit. `/compose` was the page for the first.
//
// Before those, everything came after a `#`: `/#/builds/mob-farm`. Such links go on to the address that they have now.

export type Page = "viewer" | "browse" | "help";
/** The two ways to work on a schematic. */
export type Mode = "source" | "build";

export interface Route {
  view: Page;
  /** The library path asked for, such as "components/torch-clock". */
  path?: string;
  /** The part of the help asked for, such as "shapes" or "shapes/ready-made". */
  topic?: string;
  /** The way of working asked for. */
  mode?: Mode;
}

type Address = Pick<Location, "pathname" | "search" | "hash">;

/** Where the app is on its site, with a slash at both ends. */
const BASE = import.meta.env.BASE_URL;

const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    // A mangled escape: look the text up as written, and report it as unknown.
    return text;
  }
};

const isOld = ({ hash }: Address) => hash.startsWith("#/");

export function parseRoute(address: Address = window.location, base = BASE): Route {
  const mode = new URLSearchParams(address.search).get("mode");
  const route = readPlace(address, base);
  return route.view === "viewer" && (mode === "build" || mode === "source")
    ? { ...route, mode }
    : route;
}

function readPlace(address: Address, base: string): Route {
  const { pathname, search, hash } = address;
  const old = isOld(address);
  const place = decode(old ? hash.slice(2) : pathname.slice(base.length))
    .replace(/\/+$/, "")
    .replace(/\.html$/, "");
  const [page, ...rest] = place.split("/");
  if (place === "browse") return { view: "browse" };
  if (place === "compose") return { view: "viewer", mode: "build" };
  if (page === "help") {
    const topic = [...rest, ...(old || !hash ? [] : [decode(hash.slice(1))])].join("/");
    return topic ? { view: "help", topic } : { view: "help" };
  }
  if (old) return place ? { view: "viewer", path: place } : { view: "viewer" };
  if (place === "" || place === "index") return { view: "browse" };
  if (place === "viewer") return { view: "viewer" };
  if (place !== "community") return { view: "viewer", path: place };
  const shared = new URLSearchParams(search).get("s");
  return shared ? { view: "viewer", path: shared } : { view: "browse" };
}

export function addressOf({ view, path, topic }: Route, base = BASE): string {
  if (view === "help" && topic) {
    const [page, detail] = topic.split("/");
    return `${base}help/${encodeURIComponent(page)}${detail ? `#${encodeURIComponent(detail)}` : ""}`;
  }
  if (view !== "viewer" || !path) return base + view;
  // Not URLSearchParams, which would make the "@" and the slashes unreadable.
  return base + (path.startsWith("@") ? `community?s=${encodeURI(path)}` : encodeURI(path));
}

/** The link to a schematic. Without a path of its own it gets the plain viewer. */
export const schematicAddress = (path?: string) => addressOf({ view: "viewer", path });

export const currentAddress = () => location.pathname + location.search + location.hash;

const listeners = new Set<() => void>();

/** Calls back after every move to another address, also with Back and Forward. */
export function onNavigate(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** What the browser keeps with an address: which of the open schematics it was for. */
export interface Visit {
  tab?: string;
}
export const currentVisit = (): Visit => (history.state as Visit | null) ?? {};

/** Goes to another address of the app. What listens to that hears it once the code that asked for it is done. */
export function goTo(address: string, visit: Visit = {}) {
  if (address === currentAddress() && visit.tab === currentVisit().tab) return;
  history.pushState(visit, "", address);
  setTimeout(announce);
}

function announce() {
  replaceOldAddress();
  for (const listener of listeners) listener();
}

/** Gives an old link its new address. Not on the way back from signing in, which has a code in that place. */
function replaceOldAddress() {
  if (isOld(location) && !location.hash.startsWith("#/signed-in/"))
    history.replaceState(null, "", addressOf(parseRoute()));
}

/** Lets links to pages of the app change the page without loading everything again. */
export function setUpRoutes() {
  replaceOldAddress();
  window.addEventListener("popstate", announce);
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0) return;
    // These open a new tab or window, or download, as for any link.
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = (event.target as Element).closest<HTMLAnchorElement>("a[href]");
    if (!link || link.target || link.origin !== location.origin) return;
    // Everything else on the site is a file, such as credits.txt.
    if (!link.pathname.startsWith(BASE) || /\.\w+$/.test(link.pathname)) return;
    event.preventDefault();
    goTo(link.pathname + link.search + link.hash);
  });
}
