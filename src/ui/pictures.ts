/** How long drawing pictures may keep the page waiting at a time, in ms. */
const DRAW_TIME = 8;

const timers = new WeakMap<HTMLElement, number>();

/** Draws the pictures that an element asks for with `data-icon` or `data-item`, a few at a time, if it is on show. */
export function drawPictures(root: HTMLElement, picture: (image: HTMLImageElement) => string) {
  clearTimeout(timers.get(root));
  if (root.hidden) return;
  const start = performance.now();
  for (const image of root.querySelectorAll<HTMLImageElement>("[data-icon], [data-item]")) {
    if (performance.now() - start > DRAW_TIME) return drawPicturesLater(root, picture);
    image.src = picture(image);
    image.removeAttribute("data-icon");
    image.removeAttribute("data-item");
  }
}

/** The same, but after what the page is doing now. */
export function drawPicturesLater(root: HTMLElement, picture: (image: HTMLImageElement) => string) {
  clearTimeout(timers.get(root));
  timers.set(
    root,
    window.setTimeout(() => drawPictures(root, picture)),
  );
}
