// The popup that follows the pointer. It sits beside the hovered block's outline, never on top of it.

/** A rectangle or point in window coordinates. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const GAP = 10;

/**
 * Of the four positions just outside `block` (right, left, above, below), picks the one nearest the
 * pointer that fits in the window.
 */
function place(block: Box, x: number, y: number, width: number, height: number) {
  const { clientWidth, clientHeight } = document.documentElement;
  const within = (value: number, max: number) => Math.max(GAP, Math.min(value, max - GAP));
  const level = within(y - height / 2, clientHeight - height);
  const centred = within(x - width / 2, clientWidth - width);
  const candidates = [
    [block.right + GAP, level],
    [block.left - GAP - width, level],
    [centred, block.top - GAP - height],
    [centred, block.bottom + GAP],
  ].map(([left, top]) => ({
    left,
    top,
    fits: left >= 0 && top >= 0 && left + width <= clientWidth && top + height <= clientHeight,
    distance: Math.hypot(
      Math.max(left - x, 0, x - left - width),
      Math.max(top - y, 0, y - top - height),
    ),
  }));
  // With no room anywhere, the popup runs off the window instead of covering the block.
  return candidates.sort((a, b) => +b.fits - +a.fits || a.distance - b.distance)[0];
}

export function createTooltip() {
  const node = document.createElement("div");
  node.id = "tooltip";
  node.hidden = true;
  document.body.append(node);
  const hide = () => void (node.hidden = true);
  window.addEventListener("scroll", hide, { capture: true, passive: true });

  return {
    hide,
    show(html: string, block: Box, x: number, y: number) {
      if (node.innerHTML !== html) node.innerHTML = html;
      node.hidden = false;
      const { left, top } = place(block, x, y, node.offsetWidth, node.offsetHeight);
      node.style.left = `${left}px`;
      node.style.top = `${top}px`;
    },
  };
}
