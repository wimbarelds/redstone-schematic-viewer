// A small dialog next to what it is about. A click beside it or Escape closes it.

/** What it is about, by where that is in the window. */
export type Anchor = { getBoundingClientRect: () => DOMRect };

/** Opens it, and is done once it is closed. */
export function openPopup(box: HTMLElement, at: Anchor): Promise<void> {
  box.classList.add("popup-dialog");
  document.body.append(box);
  box.showPopover();
  const from = at.getBoundingClientRect();
  const { offsetWidth, offsetHeight } = box;
  const isBelow = from.bottom + offsetHeight + 8 < window.innerHeight;
  box.style.left = `${Math.max(8, Math.min(from.left, window.innerWidth - offsetWidth - 8))}px`;
  box.style.top = `${isBelow ? from.bottom + 6 : Math.max(8, from.top - offsetHeight - 6)}px`;
  return new Promise((resolve) => {
    box.addEventListener("toggle", (event) => {
      if ((event as ToggleEvent).newState !== "closed") return;
      box.remove();
      resolve();
    });
  });
}
