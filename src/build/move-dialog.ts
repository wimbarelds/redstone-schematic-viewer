// Asks what to do with the blocks that are where others are moved to.
import { make } from "../ui/elements";
import type { MoveOptions } from "./move-cells";
import { openPopup, type Anchor } from "./popup-dialog";

const HOW: Array<[MoveOptions["how"], text: string, more: string]> = [
  ["replace", "Replace them", "What is there is gone."],
  ["swap", "Swap places", "What is there goes to the cells that come free."],
  ["keep", "Keep them", "Moved blocks that land on them are left out."],
];

/** What was chosen the last time. */
let usual: MoveOptions["how"] = "replace";

/** `blocks` says what is in the way, and `asksEmpty` whether there are blocks where empty cells would go. */
export async function askMove(
  blocks: string,
  asksEmpty: boolean,
  at: Anchor,
): Promise<MoveOptions | undefined> {
  let chosen: MoveOptions | undefined;
  const empty = make("input", { type: "checkbox" });
  const radios = HOW.map(([value]) =>
    make("input", { type: "radio", name: "move-how", value, checked: value === usual }),
  );
  const now = () => radios.find(({ checked }) => checked)!.value as MoveOptions["how"];
  const check = () => (empty.disabled = now() === "keep");
  const cancel = make("button", { type: "button", click: () => box.hidePopover() }, "Cancel");
  const form = make(
    "form",
    {},
    make(
      "div",
      { class: "move-options", role: "radiogroup", "aria-label": "What to do with them" },
      ...HOW.map(([, text, more], i) =>
        make(
          "label",
          {},
          radios[i],
          make("span", {}, text, make("small", { class: "muted" }, more)),
        ),
      ),
    ),
    asksEmpty &&
      make("label", { class: "move-empty" }, empty, "Empty cells of the selection count too"),
    make(
      "div",
      { class: "dialog-actions" },
      cancel,
      make("button", { type: "submit", class: "primary-btn" }, "Move"),
    ),
  );
  const box = make(
    "div",
    { id: "move-dialog", popover: "auto", role: "dialog", "aria-label": "Move the blocks" },
    make("h3", {}, "There are blocks there already"),
    make("p", { class: "muted" }, blocks),
    form,
  );
  form.addEventListener("change", check);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    usual = now();
    chosen = { how: usual, withEmpty: empty.checked && !empty.disabled };
    box.hidePopover();
  });
  check();
  const closed = openPopup(box, at);
  radios.find(({ checked }) => checked)!.focus();
  await closed;
  return chosen;
}
