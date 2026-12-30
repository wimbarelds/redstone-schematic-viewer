// Asks which symbol a block gets in the legend, with those that fit it best.
import { tip } from "../ui/tips";
import { make } from "../ui/elements";
import { openPopup } from "./popup-dialog";
import { fitOf, POOR, suggestSymbols, wordFor, type Fit, type SymbolScope } from "./symbols";

/** Gives the symbol that was chosen, or nothing if it was closed. */
export async function askSymbol(
  block: string,
  scope: SymbolScope,
  icon: string,
  at: HTMLElement,
): Promise<string | undefined> {
  const suggestions = suggestSymbols(block, scope);
  let value = suggestions[0]?.symbol ?? "";
  /** Whether it was asked to use one that does not fit well. */
  let sure = false;
  let chosen: string | undefined;

  const input = make("input", {
    type: "text",
    value,
    maxlength: 6,
    spellcheck: "false",
    autocomplete: "off",
    "aria-label": "Symbol",
  });
  const rows = make("div", { class: "symbol-options" });
  const note = make("p", { role: "status" });
  const add = make("button", { type: "button", class: "primary-btn" });
  const box = make(
    "div",
    {
      id: "symbol-dialog",
      popover: "auto",
      role: "dialog",
      "aria-label": "A symbol for the block",
    },
    make(
      "header",
      {},
      make("img", { src: icon, alt: "" }),
      make(
        "div",
        {},
        make("b", {}, scope.titleOf(block)),
        make("small", { class: "muted" }, "Not in the legend yet. Which symbol should it get?"),
      ),
    ),
    rows,
    make("label", { class: "symbol-own" }, make("span", {}, "Or your own"), input, add),
    note,
  );

  const meter = (fit: Fit) =>
    make(
      "span",
      { class: `symbol-fit ${wordFor(fit).toLowerCase()}` },
      make("i", { style: `--score: ${fit.score}%` }),
      make("span", {}, `${wordFor(fit)}, ${fit.score}`),
    );
  function draw() {
    rows.replaceChildren(
      ...suggestions.map((fit) => {
        const row = make(
          "button",
          { type: "button", "aria-pressed": fit.symbol === value, ...tip(fit.why.join(". ")) },
          make("code", {}, fit.symbol),
          meter(fit),
          make("small", { class: "muted" }, fit.why[0]),
        );
        row.addEventListener("click", () => {
          value = input.value = fit.symbol;
          sure = false;
          draw();
          add.focus();
        });
        return row;
      }),
    );
    const fit = fitOf(value, block, scope);
    note.textContent = !value
      ? ""
      : fit.taken
        ? `${fit.why[0]}.`
        : sure
          ? `${value} is a poor fit. ${fit.why.at(-1)}. Use it anyway?`
          : "";
    add.disabled = Boolean(fit.taken);
    add.textContent = sure ? "Use it anyway" : value ? `Add as ${value}` : "Add";
  }
  function finish() {
    const fit = fitOf(value, block, scope);
    if (fit.taken) return;
    if (fit.score < POOR && !sure) {
      sure = true;
      return draw();
    }
    chosen = value;
    box.hidePopover();
  }
  input.addEventListener("input", () => {
    value = input.value.trim();
    sure = false;
    draw();
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") finish();
  });
  add.addEventListener("click", finish);

  draw();
  const closed = openPopup(box, at);
  input.select();
  await closed;
  return chosen;
}
