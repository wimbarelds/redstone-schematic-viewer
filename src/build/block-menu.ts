// The blocks to put in a slice: those of the legend first, and then all blocks, in groups like in the game.
import { drawing, make } from "../ui/elements";
import { tip, type TipExtra } from "../ui/tips";
import { groupBlocks, searchBlocks, type BlockGroup } from "./block-groups";
import type { LegendRow } from "./symbols";

export interface Choice {
  /** Nothing, to empty the cell. */
  symbol?: string | null;
  /** A block without a symbol in the legend. */
  block?: string;
}

interface Options {
  allBlocks: () => string[];
  itemOf: (id: string) => string | undefined;
  icon: (id: string) => string;
  titleOf: (id: string) => string;
  onPick: (choice: Choice, at: HTMLElement) => void;
}

const LIST = "M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01";

export function createBlockMenu(box: HTMLElement, cb: Options) {
  const { titleOf } = cb;
  const slots = make("div", {
    "data-tip-now": "",
    class: "slots",
    id: "block-slots",
    role: "tabpanel",
  });
  const tabs = make("div", { class: "block-tabs", role: "tablist", "aria-label": "Blocks" });
  const search = make("input", {
    type: "search",
    placeholder: "Search all blocks",
    "aria-label": "Search all blocks",
  });
  box.append(search, tabs, slots);

  let groups: BlockGroup[] | undefined;
  const allGroups = () => (groups ??= groupBlocks(cb.allBlocks(), cb.itemOf));
  let tab = "Legend";
  let legend: LegendRow[] = [];
  /** The symbols of the cells that are selected. */
  let marked: Array<string | undefined> = [];

  const lazy = new IntersectionObserver(
    (seen) => {
      for (const { isIntersecting, target } of seen) {
        if (!isIntersecting) continue;
        lazy.unobserve(target);
        const image = target as HTMLImageElement;
        image.src = cb.icon(image.dataset.id!);
      }
    },
    { root: slots, rootMargin: "80px" },
  );
  const picture = (id: string | undefined) => {
    const image = make("img", { alt: "", draggable: "false", "data-id": id });
    if (id) lazy.observe(image);
    return image;
  };

  function slot({ symbol, block }: Choice, formula?: string) {
    const known = symbol ?? legend.find((row) => row.block === block && !row.formula)?.symbol;
    const title = symbol === null ? "Empty" : block ? titleOf(block) : (formula ?? known ?? "");
    const about: TipExtra =
      symbol === null
        ? { keys: "Delete" }
        : {
            more: !known
              ? "Not in the legend yet"
              : formula
                ? `${known}, depends on ${formula.replace(/[{}]/g, "").trim()}`
                : `${known} in the legend`,
          };
    const isMarked =
      marked.length > 0 &&
      marked.every((one) => (symbol === null ? one === undefined : one && one === known));
    const button = make(
      "button",
      {
        type: "button",
        class: "slot",
        "aria-label": title,
        "aria-pressed": isMarked,
        ...tip(title, about),
        tabindex: -1,
      },
      symbol === null ? make("span", { class: "slot-empty" }) : picture(block),
      symbol && make("b", {}, symbol),
    );
    button.addEventListener("click", () =>
      cb.onPick(symbol === null ? { symbol } : { symbol: known, block }, button),
    );
    return button;
  }

  function drawTabs() {
    const isSearch = search.value.trim() !== "";
    const all = [{ name: "Legend", icon: "" }, ...allGroups()];
    const hadFocus = tabs.contains(document.activeElement);
    tabs.replaceChildren(
      ...all.map((group) => {
        const isShown = !isSearch && group.name === tab;
        const button = make(
          "button",
          {
            type: "button",
            role: "tab",
            "aria-label": group.name,
            ...tip(group.name),
            "aria-selected": isShown,
            "aria-controls": "block-slots",
            tabindex: group.name === tab ? 0 : -1,
          },
          group.icon ? make("img", { alt: "", src: cb.icon(group.icon) }) : drawing(LIST),
          make("span", {}, group.name),
        );
        button.addEventListener("click", () => {
          tab = group.name;
          search.value = "";
          draw();
          slots.scrollTop = 0;
        });
        return button;
      }),
    );
    if (hadFocus) tabs.querySelector<HTMLElement>("[tabindex='0']")?.focus();
  }

  function draw() {
    drawTabs();
    const query = search.value.trim();
    const { scrollTop } = slots;
    const focused = [...slots.children].indexOf(document.activeElement!);
    lazy.disconnect();
    const isLegend = !query && tab === "Legend";
    const list = isLegend
      ? [
          slot({ symbol: null }),
          ...legend.map(({ symbol, block, formula }) => slot({ symbol, block }, formula)),
        ]
      : (query
          ? searchBlocks(allGroups(), query, titleOf)
          : allGroups().find((group) => group.name === tab)!.blocks
        ).map((block) => slot({ block }));
    slots.replaceChildren(...list);
    if (!list.length) slots.append(make("p", { class: "muted" }, "No block with that name."));
    slots.scrollTop = scrollTop;
    const at = (slots.children[focused] ?? slots.firstElementChild) as HTMLElement | null;
    if (at) at.tabIndex = 0;
    if (focused >= 0) at?.focus({ preventScroll: true });
  }

  search.addEventListener("input", () => {
    draw();
    slots.scrollTop = 0;
  });
  search.addEventListener("keydown", (event) => {
    if (event.key === "Enter") slots.querySelector<HTMLElement>(".slot")?.click();
    if (event.key !== "Escape" || !search.value) return;
    event.stopPropagation();
    search.value = "";
    draw();
  });
  tabs.addEventListener("keydown", (event) => {
    const all = [...tabs.children] as HTMLElement[];
    const at = all.indexOf(event.target as HTMLElement);
    const to = { ArrowLeft: at - 1, ArrowRight: (at + 1) % all.length, Home: 0, End: -1 }[
      event.key
    ];
    if (to === undefined) return;
    event.preventDefault();
    all.at(to)!.click();
  });
  // One tab stop for all slots, with the arrow keys to go through them.
  slots.addEventListener("keydown", (event) => {
    const all = [...slots.querySelectorAll<HTMLElement>(".slot")];
    const at = all.indexOf(event.target as HTMLElement);
    if (at < 0) return;
    const wide = Math.max(1, all.filter(({ offsetTop }) => offsetTop === all[0].offsetTop).length);
    const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -wide, ArrowDown: wide }[event.key];
    const next = by && all[at + by];
    if (!next) return;
    event.preventDefault();
    event.stopPropagation();
    all[at].tabIndex = -1;
    next.tabIndex = 0;
    next.focus();
  });

  let had = "";
  return {
    /** Shows this legend, and which of it is in the cells that are selected. */
    render(rows: LegendRow[], symbols: Array<string | undefined>) {
      const key = JSON.stringify([rows, symbols]);
      if (key === had) return;
      had = key;
      legend = rows;
      marked = symbols;
      draw();
    },
    /** Draws the icons again, for another texture pack. */
    refresh() {
      had = "";
    },
    search() {
      search.focus();
      search.select();
    },
  };
}
