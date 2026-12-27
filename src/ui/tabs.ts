/**
 * Makes the buttons in a tablist into tabs, each with its name in `data-tab`. Tab stops at the one that is
 * selected, and from there the arrow keys, Home and End go to the others.
 *
 * With `eager`, going to a tab also selects it, which is for what can be shown at once.
 * Returns a function that marks another one as selected, without calling `onSelect`.
 */
export function createTabs<Name extends string>(
  list: HTMLElement,
  panel: HTMLElement | undefined,
  onSelect: (name: Name) => void,
  { eager = true } = {},
) {
  const tabs = [...list.querySelectorAll<HTMLButtonElement>("[role=tab]")];

  function mark(name: Name) {
    for (const tab of tabs) {
      const selected = tab.dataset.tab === name;
      tab.ariaSelected = String(selected);
      tab.tabIndex = selected ? 0 : -1;
      if (selected) panel?.setAttribute("aria-labelledby", tab.id);
    }
  }

  list.addEventListener("click", (event) => {
    const tab = (event.target as HTMLElement).closest<HTMLButtonElement>("[role=tab]");
    if (!tab) return;
    mark(tab.dataset.tab as Name);
    onSelect(tab.dataset.tab as Name);
  });
  list.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    const shown = tabs.filter((tab) => !tab.hidden);
    const at = shown.indexOf(event.target as HTMLButtonElement);
    const to = {
      ArrowLeft: at - 1,
      ArrowRight: (at + 1) % shown.length,
      Home: 0,
      End: -1,
    }[event.key];
    if (at < 0 || to === undefined) return;
    event.preventDefault();
    const next = shown.at(to)!;
    next.focus();
    if (eager) next.click();
  });
  return mark;
}
