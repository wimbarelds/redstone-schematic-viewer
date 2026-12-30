// The popup that follows the pointer. It sits next to what it is about, never on top
// of that or under the cursor.

/** A rectangle or point in window coordinates. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const GAP = 10;
/** How far the cursor reaches from the point that it points with. */
const CURSOR = { width: 18, height: 26 };

/**
 * Where a popup of this size goes: above `block` if there is room. Otherwise it is the nearest to the
 * pointer of right, left and below, past the cursor.
 */
export function placeTooltip(
  block: Box,
  { x, y }: { x: number; y: number },
  { width, height }: { width: number; height: number },
  view: { width: number; height: number },
) {
  const within = (value: number, max: number) => Math.max(GAP, Math.min(value, max - GAP));
  const level = within(y - height / 2, view.height - height);
  const centred = within(x - width / 2, view.width - width);
  const [above, ...others] = [
    [centred, block.top - GAP - height],
    [Math.max(block.right + GAP, x + CURSOR.width), level],
    [block.left - GAP - width, level],
    [centred, Math.max(block.bottom + GAP, y + CURSOR.height)],
  ].map(([left, top]) => ({
    left,
    top,
    fits: left >= 0 && top >= 0 && left + width <= view.width && top + height <= view.height,
    distance: Math.hypot(
      Math.max(left - x, 0, x - left - width),
      Math.max(top - y, 0, y - top - height),
    ),
  }));
  if (above.fits) return above;
  // With no room anywhere, the popup runs off the window instead of covering the block.
  return others.sort((a, b) => +b.fits - +a.fits || a.distance - b.distance)[0];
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
      const { clientWidth, clientHeight } = document.documentElement;
      const { left, top } = placeTooltip(
        block,
        { x, y },
        { width: node.offsetWidth, height: node.offsetHeight },
        { width: clientWidth, height: clientHeight },
      );
      node.style.left = `${left}px`;
      node.style.top = `${top}px`;
    },
  };
}
export type Tooltip = ReturnType<typeof createTooltip>;
