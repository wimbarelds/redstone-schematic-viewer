// The keys of the editor, as far as the browser does not have them, and typing in several places at once.
import type { CanvasEditor } from "./canvas-editor";
import {
  copyLines,
  erase,
  indent,
  INDENT,
  insert,
  move,
  moveLines,
  outdent,
  selectNext,
  toggleComment,
  type Move,
  type Selection,
} from "./edits";

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
/** Is Ctrl held, or on a Mac Cmd? */
export const hasCtrl = (event: KeyboardEvent | MouseEvent) =>
  isMac ? event.metaKey : event.ctrlKey;

const MOVES: Record<string, Move> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
  Home: "home",
  End: "end",
};

/** A new line, as far in as the one before it, or further below a header. */
function newLine(text: string, at: number): string {
  const before = text.slice(text.lastIndexOf("\n", at - 1) + 1, at);
  return `\n${before.match(/^ */)![0]}${before.trimEnd().endsWith(":") ? INDENT : ""}`;
}

export function attachKeys(editor: CanvasEditor) {
  const { textarea } = editor;
  /** What Ctrl+D selected from a caret, for which it only finds whole words. */
  let word: Selection | undefined;
  /** Set while a command writes the text, which some browsers announce like typing. */
  let writing = false;

  const typeEach = (selections: Selection[], textAt: (at: number) => string) => {
    const starts = selections.map((s) => Math.min(s.anchor, s.head)).sort((a, b) => a - b);
    editor.edit(insert(selections, starts.map(textAt)));
  };

  /** Does what a key is for, and says if that was anything. */
  function press(event: KeyboardEvent): boolean {
    const { key, altKey, shiftKey } = event;
    const ctrl = hasCtrl(event);
    const text = textarea.value;
    const selections = editor.selections();
    const several = selections.length > 1;

    if (ctrl && !altKey && !shiftKey && key.toLowerCase() === "d") {
      const last = selections.at(-1)!;
      const isSame = (s?: Selection) => s?.anchor === last.anchor && s.head === last.head;
      const starts = last.anchor === last.head;
      const next = selectNext(text, selections, starts || isSame(word));
      if (starts || isSame(word)) word = next.at(-1);
      editor.select(next);
      return true;
    }
    if (ctrl && !altKey && key === "/") {
      editor.edit(toggleComment(text, selections));
      return true;
    }
    if (altKey && !ctrl && (key === "ArrowUp" || key === "ArrowDown")) {
      const by = key === "ArrowUp" ? -1 : 1;
      const edit = (shiftKey ? copyLines : moveLines)(text, selections, by);
      if (edit) editor.edit(edit);
      return true;
    }
    if (altKey) return false;
    if (key === "Tab" && !ctrl) {
      const spansLines = selections.some((s) =>
        text.slice(Math.min(s.anchor, s.head), Math.max(s.anchor, s.head)).includes("\n"),
      );
      editor.edit(
        shiftKey
          ? outdent(text, selections)
          : spansLines
            ? indent(text, selections)
            : insert(selections, INDENT),
      );
      return true;
    }
    if (key === "Enter" && !ctrl) {
      if (
        !several &&
        (selections[0].anchor !== selections[0].head || newLine(text, selections[0].head) === "\n")
      )
        return false;
      typeEach(selections, (at) => newLine(text, at));
      return true;
    }
    if (key === "Escape" && !several) {
      // As Tab indents, this is the way to go on to the rest of the page.
      textarea.blur();
      return true;
    }
    if (!several) return false;
    if (key === "Escape") {
      editor.select(selections.slice(-1));
      return true;
    }
    const where = MOVES[key];
    if (!where || (ctrl && where !== "left" && where !== "right")) return false;
    editor.select(move(text, selections, where, { word: ctrl, extend: shiftKey }));
    return true;
  }

  textarea.addEventListener("keydown", (event) => {
    if (!event.defaultPrevented && !event.isComposing && press(event)) event.preventDefault();
  });

  textarea.addEventListener("beforeinput", (event) => {
    if (writing || editor.selections().length < 2 || event.defaultPrevented || !event.cancelable)
      return;
    const text = textarea.value;
    const selections = editor.selections();
    const type = event.inputType;
    const deletes = type.match(/^delete(Content|Word)(Backward|Forward)$/);
    if (type !== "insertText" && type !== "insertLineBreak" && !deletes) return;
    event.preventDefault();
    writing = true;
    try {
      if (deletes)
        editor.edit(
          erase(text, selections, deletes[2] === "Backward" ? -1 : 1, deletes[1] === "Word"),
        );
      else if (type === "insertText") editor.edit(insert(selections, event.data ?? ""));
      else typeEach(selections, (at) => newLine(text, at));
    } finally {
      writing = false;
    }
  });

  // The clipboard has a line for each selection, and gives one to each if there are as many.
  const copy = (event: ClipboardEvent) => {
    const selections = editor.selections();
    if (selections.length < 2) return;
    event.preventDefault();
    const parts = selections
      .map((s) => [Math.min(s.anchor, s.head), Math.max(s.anchor, s.head)])
      .sort((a, b) => a[0] - b[0])
      .map(([start, end]) => textarea.value.slice(start, end));
    event.clipboardData?.setData("text/plain", parts.join("\n"));
    if (event.type === "cut") editor.edit(insert(selections, ""));
  };
  textarea.addEventListener("copy", copy);
  textarea.addEventListener("cut", copy);
  textarea.addEventListener("paste", (event) => {
    const selections = editor.selections();
    if (selections.length < 2) return;
    event.preventDefault();
    const pasted = (event.clipboardData?.getData("text/plain") ?? "").replace(/\r\n?/g, "\n");
    const lines = pasted.split("\n");
    editor.edit(insert(selections, lines.length === selections.length ? lines : pasted));
  });
}
