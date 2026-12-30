// The tabs in the top bar: Browse, and one for each schematic that is open.
import { setTip } from "./tips";
import { drawing, make } from "./elements";

export interface SchematicTab {
  id: string;
  title: string;
  /** It has changes that are not saved. */
  changed: boolean;
}

interface Options {
  list: HTMLElement;
  /** The link to the Browse page, which comes first. */
  browse: HTMLElement;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
}

interface Drawn {
  box: HTMLElement;
  tab: HTMLButtonElement;
  title: HTMLElement;
  close: HTMLButtonElement;
}

const CROSS = "M7 7l10 10M17 7 7 17";

export function createSchematicTabs({ list, browse, onSelect, onClose }: Options) {
  const drawn = new Map<string, Drawn>();
  let shown = "";

  function draw(id: string): Drawn {
    const title = make("span");
    const tab = make(
      "button",
      { type: "button", role: "tab", "data-id": id, click: () => onSelect(id) },
      title,
    );
    const close = make(
      "button",
      { type: "button", class: "tab-close", tabindex: -1, click: () => onClose(id) },
      drawing(CROSS),
    );
    const box = make("div", { class: "page-tab", role: "presentation" }, tab, close);
    // As in a browser, the middle button closes it.
    box.addEventListener("auxclick", (event) => {
      if (event.button === 1) onClose(id);
    });
    box.addEventListener("mousedown", (event) => {
      if (event.button === 1) event.preventDefault();
    });
    return { box, tab, title, close };
  }

  const all = () => [...list.querySelectorAll<HTMLElement>("[role=tab]")];

  list.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    const tabs = all();
    const at = tabs.indexOf(event.target as HTMLElement);
    if (at < 0) return;
    const { id } = tabs[at].dataset;
    if (event.key === "Delete" && id) {
      event.preventDefault();
      (tabs[at + 1] ?? tabs[at - 1]).focus();
      return onClose(id);
    }
    const to = {
      ArrowLeft: at - 1,
      ArrowRight: (at + 1) % tabs.length,
      Home: 0,
      End: -1,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    // Opening one takes a while, so that waits for Enter.
    tabs.at(to)!.focus();
  });

  return {
    /** Shows these tabs. Without a selected one it is a page without a tab, and with "" it is Browse. */
    render(tabs: SchematicTab[], selected: string | undefined) {
      for (const [id, { box }] of drawn)
        if (!tabs.some((tab) => tab.id === id)) {
          box.remove();
          drawn.delete(id);
        }
      let last: HTMLElement = browse;
      for (const { id, title, changed } of tabs) {
        let one = drawn.get(id);
        if (!one) drawn.set(id, (one = draw(id)));
        if (last.nextElementSibling !== one.box) last.after(one.box);
        last = one.box;
        if (one.title.textContent !== title) one.title.textContent = title;
        setTip(one.tab, title, { more: changed ? "Not saved" : undefined });
        one.close.ariaLabel = `Close ${title}`;
        setTip(one.close, one.close.ariaLabel);
        one.box.classList.toggle("changed", changed);
      }
      for (const tab of all()) {
        const isShown = selected !== undefined && (tab.dataset.id ?? "") === selected;
        tab.ariaSelected = String(isShown);
        tab.tabIndex = isShown || (selected === undefined && tab === browse) ? 0 : -1;
        (tab === browse ? tab : tab.parentElement!).classList.toggle("selected", isShown);
      }
      const now = `${selected} ${tabs.length}`;
      if (now === shown) return;
      shown = now;
      const box = selected ? drawn.get(selected)?.box : browse;
      box?.scrollIntoView({ block: "nearest", inline: "nearest" });
    },
  };
}
