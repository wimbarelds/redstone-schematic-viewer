// Undo and redo for a text, with what was selected. The browser has its own for a text area, but only one for all the
// schematics that are open in it, and it loses that as soon as something else is put in.
import type { Selection } from "./edits";

export interface Version {
  text: string;
  selections: Selection[];
}

interface Step {
  before: Version;
  after: Version;
}

/** Typing goes on in the same step until a pause of this long, in ms. */
const PAUSE = 1000;
const MOST = 300;

export type History = ReturnType<typeof createHistory>;

const isSame = (a: Version, b: Version) =>
  a.text === b.text && JSON.stringify(a.selections) === JSON.stringify(b.selections);

export function createHistory() {
  const past: Step[] = [];
  const future: Step[] = [];
  /** The kind of typing that the last step can go on with, and when that was. */
  let typing: { kind: string; at: number } | undefined;

  return {
    get canUndo() {
      return past.length > 0;
    },
    get canRedo() {
      return future.length > 0;
    },
    /** `kind` is for typing, such as adding or removing letters: more of the same is undone along with it. */
    record(before: Version, after: Version, kind?: string, now = performance.now()) {
      if (before.text === after.text) return;
      future.length = 0;
      const last = past.at(-1);
      const goesOn = kind && typing?.kind === kind && now - typing.at < PAUSE;
      if (last && goesOn && isSame(last.after, before)) last.after = after;
      else past.push({ before, after });
      if (past.length > MOST) past.shift();
      typing = kind ? { kind, at: now } : undefined;
    },
    undo(): Version | undefined {
      const step = past.pop();
      typing = undefined;
      if (step) future.push(step);
      return step?.before;
    },
    redo(): Version | undefined {
      const step = future.pop();
      typing = undefined;
      if (step) past.push(step);
      return step?.after;
    },
  };
}
