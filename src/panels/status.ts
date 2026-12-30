// What the app has to say, at the bottom of the window: good news for a moment, and what went wrong until it is closed.
import { setTip } from "../ui/tips";
import { element } from "../ui/elements";

/** How long good news stays, in milliseconds. */
const MOMENT = 4000;

export type Status = ReturnType<typeof createStatus>;

export function createStatus(node: HTMLElement) {
  let timer = 0;

  function show(text: string, ...more: HTMLElement[]) {
    clearTimeout(timer);
    node.classList.toggle("failed", more.length > 0);
    node.replaceChildren(element("span", text), ...more);
  }
  const clear = () => {
    clearTimeout(timer);
    node.classList.remove("failed");
    node.replaceChildren();
  };

  return {
    /** Stays until there is something else to say. */
    busy: () => show("…"),
    say(text: string) {
      show(text);
      timer = window.setTimeout(clear, MOMENT);
    },
    fail(problem: unknown) {
      const close = element("button", "✕");
      close.type = "button";
      close.ariaLabel = "Close";
      setTip(close, "Close");
      close.addEventListener("click", clear);
      show(problem instanceof Error ? problem.message : String(problem), close);
    },
  };
}
