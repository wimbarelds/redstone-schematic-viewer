// Asks which note blocks get: one that there is already, or a new one.
import { noteColour } from "../scene/note-marks";
import { make } from "../ui/elements";
import { openPopup } from "./popup-dialog";

export interface NoteChoice {
  number: number;
  /** What it says, or what kind of contents it has if it says nothing. */
  text: string;
  /** What is in the block, as HTML. */
  contents: string;
}

export const noteBadge = (number: number) =>
  make("b", { class: "note-number", style: `background: ${noteColour(number)}` }, String(number));

/** Gives the number of the note that was chosen, or the text of a new one, or nothing if it was closed. */
export async function askNote(
  notes: NoteChoice[],
  at: HTMLElement,
): Promise<number | string | undefined> {
  let chosen: number | string | undefined;
  const input = make("input", { type: "text", autocomplete: "off", "aria-label": "A new note" });
  const add = make("button", { type: "submit", class: "primary-btn", disabled: true }, "Add");
  const form = make("form", {}, input, add);
  const box = make(
    "div",
    { id: "note-dialog", popover: "auto", role: "dialog", "aria-label": "Add a note" },
    make("h3", {}, "Add a note"),
    notes.length > 0 &&
      make(
        "div",
        { class: "note-options" },
        ...notes.map(({ number, text, contents }) => {
          const inside = make("span", { class: "note-contents" });
          inside.innerHTML = contents;
          const pick = () => {
            chosen = number;
            box.hidePopover();
          };
          return make(
            "button",
            { type: "button", click: pick },
            noteBadge(number),
            make("span", {}, text, contents !== "" && inside),
          );
        }),
      ),
    notes.length > 0 && make("p", { class: "muted" }, "Or write a new one"),
    form,
  );
  input.addEventListener("input", () => (add.disabled = !input.value.trim()));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!input.value.trim()) return;
    chosen = input.value.trim();
    box.hidePopover();
  });
  const closed = openPopup(box, at);
  (box.querySelector<HTMLElement>(".note-options button") ?? input).focus();
  await closed;
  return chosen;
}
