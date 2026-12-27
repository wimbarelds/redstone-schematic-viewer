// The field over a name that gives it another one everywhere.
import { element } from "../ui/elements";
import type { CanvasEditor, EditorSpan } from "./canvas-editor";

interface Rename {
  /** What is renamed, or why it cannot be. */
  at: EditorSpan;
  name: string;
  refused?: string;
  /** Does it, or returns why it cannot be this name. `isTrial` only asks. */
  apply: (name: string, isTrial: boolean) => string | undefined;
}

export function createRename(editor: CanvasEditor) {
  const box = element("form", "", "rename");
  const input = element("input");
  input.setAttribute("aria-label", "New name");
  input.spellcheck = false;
  input.autocomplete = "off";
  const note = element("p");
  note.role = "status";
  box.append(input, note);
  box.hidden = true;
  document.body.append(box);
  let current: Rename | undefined;

  function close(backToText: boolean) {
    if (!current) return;
    current = undefined;
    box.hidden = true;
    if (backToText) editor.textarea.focus({ preventScroll: true });
  }

  function check() {
    const problem = input.value === current?.name ? undefined : current?.apply(input.value, true);
    note.textContent = problem ?? "Enter to rename, Esc to cancel";
    note.classList.toggle("error", problem !== undefined);
  }

  input.addEventListener("input", check);
  box.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!current) return;
    const { name, apply } = current;
    if (input.value !== name && apply(input.value, true)) return check();
    const next = input.value;
    close(true);
    if (next !== name) apply(next, false);
  });
  box.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    close(true);
  });
  box.addEventListener("focusout", (event) => {
    // Another window can have the focus for a while.
    if (document.hasFocus() && !box.contains(event.relatedTarget as Node | null)) close(false);
  });
  editor.textarea.addEventListener("scroll", () => close(false));

  return function show(rename: Rename) {
    current = rename;
    box.hidden = false;
    input.hidden = rename.refused !== undefined;
    input.value = rename.name;
    input.style.width = `${Math.max(rename.name.length + 6, 18)}ch`;
    if (rename.refused) {
      note.textContent = rename.refused;
      note.classList.remove("error");
    } else check();
    // Only now it has the size that it will have.
    const { left, top, bottom } = editor.boxOf(rename.at);
    const below = bottom + box.offsetHeight + 8 < window.innerHeight;
    box.style.left = `${Math.max(8, Math.min(left - 8, window.innerWidth - box.offsetWidth - 8))}px`;
    box.style.top = `${below ? bottom + 2 : top - box.offsetHeight - 2}px`;
    if (rename.refused) {
      box.tabIndex = -1;
      box.focus({ preventScroll: true });
    } else {
      input.focus({ preventScroll: true });
      input.select();
    }
  };
}
