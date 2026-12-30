// The schematics that are open, each in a tab of its own, with how you were looking at it and working on it.
import type { BuildState } from "./build/state";
import { newBuildState } from "./build/state";
import { newState, type EditorState } from "./editor/canvas-editor";
import type { Value } from "./language/expr";
import { findEntry, type Entry } from "./library/catalog";
import type { PartsState } from "./panels/parts";
import type { Camera } from "./scene/viewer";

export type LayerMode = "all" | "single" | "above" | "below";

export interface OpenSchematic {
  id: string;
  /** Where it is in the library, if it is. */
  entry?: Entry;
  /** The path that it had in the library, for one that somebody else shares and that is not loaded yet. */
  path?: string;
  title: string;
  /** What the text is when nothing has been changed. */
  savedText: string;
  /** The text, with its history. That of the one on show is behind, as that is in the editor. */
  editor: EditorState;
  params: Record<string, Value>;
  layerMode: LayerMode;
  /** The layer that was chosen, from the bottom. The modes that show several include it. */
  layer: number;
  explode: number;
  parts: PartsState;
  build: BuildState;
  camera?: Camera;
}

/** A text as the editor has it, to see whether that is still the same. */
export const plainBreaks = (text: string) => text.replace(/\r\n?/g, "\n");

/** Starts it with everything on show. */
export const freshView = () => ({
  params: {},
  layerMode: "all" as const,
  layer: 0,
  explode: 0,
  parts: {
    hidden: new Set<string>(),
    locks: new Map<string, boolean>(),
    open: new Set<string>(),
  },
  build: newBuildState(),
  camera: undefined,
});

interface Saved {
  id: string;
  path?: string;
  text: string;
  saved: string;
  title: string;
}

/** For this tab of the browser, until it is closed. */
const KEY = "open-schematics";

export function createWorkspace() {
  let tabs: OpenSchematic[] = [];
  let next = 0;
  /** Not the same after a reload either, as the browser keeps them with the addresses it went to. */
  const newId = () => `${Date.now().toString(36)}-${next++}`;

  return {
    get tabs(): readonly OpenSchematic[] {
      return tabs;
    },
    find: (id: string | undefined) => tabs.find((tab) => tab.id === id),
    /** The one that shows a schematic of the library. */
    of(entry: Entry) {
      const known = tabs.find((tab) => tab.entry?.key === entry.key);
      if (known) return known;
      // What somebody else shares is not there yet when the tabs are.
      const waits = tabs.find((tab) => !tab.entry && tab.path === entry.path);
      if (waits) waits.entry = entry;
      return waits;
    },
    /** Opens another one, at the end. */
    add(written: string, title: string, entry?: Entry): OpenSchematic {
      const text = plainBreaks(written);
      const tab: OpenSchematic = {
        id: newId(),
        entry,
        path: entry?.path,
        title,
        savedText: text,
        editor: newState(text),
        ...freshView(),
      };
      tabs.push(tab);
      return tab;
    },
    /** Closes one, and returns the one that is next to it. */
    remove(tab: OpenSchematic): OpenSchematic | undefined {
      const at = tabs.indexOf(tab);
      tabs = tabs.filter((other) => other !== tab);
      return tabs[at] ?? tabs[at - 1];
    },
    /** Keeps what is open for when the page is loaded again. */
    store(active: OpenSchematic | undefined) {
      const list = tabs.map(({ id, path, editor, savedText, title }): Saved => ({
        id,
        path,
        text: editor.text,
        saved: savedText,
        title,
      }));
      try {
        sessionStorage.setItem(KEY, JSON.stringify({ active: active?.id, list }));
      } catch (error) {
        // There is a limit to how much fits.
        console.warn(error);
      }
    },
    /** Opens what was open before the page was loaded again, and returns the one that was on show. */
    restore(): OpenSchematic | undefined {
      let saved: { active?: string; list: Saved[] };
      try {
        saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null") ?? { list: [] };
      } catch {
        return undefined;
      }
      tabs = saved.list.map(({ id, path, text, saved: before, title }) => {
        const entry = path === undefined ? undefined : findEntry(path);
        // It may have been changed since, as here while the app is being worked on.
        const now = entry ? plainBreaks(entry.text) : before;
        return {
          id,
          entry,
          path,
          title,
          savedText: now,
          editor: newState(text === before ? now : text),
          ...freshView(),
        };
      });
      return tabs.find(({ id }) => id === saved.active) ?? tabs[0];
    },
  };
}
