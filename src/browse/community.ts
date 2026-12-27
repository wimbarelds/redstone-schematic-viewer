// What everyone shares, as far as it is loaded. The server does the searching, a page at a time.
import { addCommunity, type Entry } from "../library/catalog";
import { listShared } from "../online/account";

export const LOADING = "Loading…";
/** How long to wait for more typing before asking the server, in milliseconds. */
const PAUSE = 300;

export type Community = ReturnType<typeof createCommunity>;

/** `onChange` hears of a new status, and whether there are other schematics or only more of them. */
export function createCommunity(onChange: (found?: "other" | "more") => void) {
  let entries: Entry[] = [];
  /** The words that `entries` are for. */
  let query: string | undefined;
  let next: string | undefined;
  /** What to say instead of how many there are: that it is loading, or what went wrong. */
  let status = "";
  /** Whether you may have shared something since. */
  let stale = false;
  let timer = 0;
  let request = 0;

  /** Forgets about what was asked and did not come in yet. */
  function stop() {
    clearTimeout(timer);
    request++;
    status = "";
  }

  async function load(words: string, after?: string) {
    stop();
    const mine = request;
    status = LOADING;
    onChange();
    try {
      const page = await listShared(words, after);
      if (mine !== request) return;
      entries = [...new Set([...(after ? entries : []), ...addCommunity(page)])];
      query = words;
      next = page.next;
      stale = false;
      status = "";
    } catch (error) {
      if (mine !== request) return;
      status = (error as Error).message;
    }
    onChange(after ? "more" : "other");
  }

  return {
    stop,
    load: (words: string) => void load(words),
    /** Loads once the typing pauses. */
    loadSoon(words: string) {
      clearTimeout(timer);
      timer = window.setTimeout(() => load(words), PAUSE);
    },
    loadMore: () => void load(query ?? "", next),
    markStale: () => void (stale = true),
    /** Whether the server has searched for these words, which also looks at notes and the like. */
    covers: (words: string) => query === words,
    get entries() {
      return entries;
    },
    get status() {
      return status;
    },
    get stale() {
      return stale;
    },
    get hasMore() {
      return next !== undefined;
    },
  };
}
