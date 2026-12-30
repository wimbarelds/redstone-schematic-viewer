// The changes since a schematic was saved, in the place of the editor.
import { tip } from "../ui/tips";
import {
  NO_CLASS,
  PALETTE,
  TOKEN_CLASSES,
  tokenizeSchematic,
  type TokenizeOptions,
} from "../language/highlight";
import { make } from "../ui/elements";
import { changesBetween, type ChangedLine, type Part } from "./changes";

const SIGN = { same: " ", removed: "−", added: "+" };
const SAY = { same: "", removed: "Removed", added: "Added" };

/** Writes parts of a text with the colours of the editor. The parts have to come in order. */
function colourer(text: string, options: TokenizeOptions) {
  const { from, to, cls } = tokenizeSchematic(text, options);
  let next = 0;
  return ({ start, end }: Part, marks: Part[]): Node[] => {
    const out: Node[] = [];
    const write = (a: number, b: number, colour?: string) => {
      // What is marked can end halfway a colour.
      for (let at = a; at < b;) {
        const mark = marks.find((one) => one.end > at);
        const isIn = mark !== undefined && mark.start <= at;
        const stop = Math.min(b, isIn ? mark.end : (mark?.start ?? b));
        const style = colour && `color: ${colour}`;
        out.push(make(isIn ? "mark" : "span", { style }, text.slice(at, stop)));
        at = stop;
      }
    };
    while (next < cls.length && to[next] <= start) next++;
    let at = start;
    for (; next < cls.length && from[next] < end; next++) {
      const [a, b] = [Math.max(at, from[next]), Math.min(end, to[next])];
      write(at, a);
      write(a, b, cls[next] === NO_CLASS ? undefined : PALETTE[TOKEN_CLASSES[cls[next]]]);
      at = b;
      if (to[next] > end) break;
    }
    write(at, end);
    return out;
  };
}

interface Options {
  /** Goes to a place in the text. */
  onGo: (offset: number) => void;
}

export function createChangesView(box: HTMLElement, { onGo }: Options) {
  return {
    /** Shows what is different, with what the colours of each of the two texts go by. */
    render(before: string, after: string, was: TokenizeOptions, is: TokenizeOptions) {
      const { hunks, respaced } = changesBetween(before, after);
      const [old, now] = [colourer(before, was), colourer(after, is)];
      const { scrollTop, scrollLeft } = box;
      const line = (one: ChangedLine) =>
        make(
          "div",
          { class: `change ${one.kind}` },
          make("i", { role: "img", "aria-label": SAY[one.kind] || null }, SIGN[one.kind]),
          ...(one.kind === "removed" ? old : now)(one, one.marks),
        );
      const sections = hunks.map(({ line: number, lines }) => {
        const first =
          lines.find(({ kind }) => kind === "added") ?? lines.find(({ kind }) => kind === "same");
        const go = { type: "button", ...tip("Go to it"), click: () => onGo(first?.start ?? 0) };
        return make("section", {}, make("button", go, `Line ${number}`), ...lines.map(line));
      });
      const about = hunks.length
        ? "Lines of which only the spacing changed are left out."
        : "Only the spacing changed.";
      box.replaceChildren(...sections, ...(respaced ? [make("p", { class: "muted" }, about)] : []));
      box.scrollTo(scrollLeft, scrollTop);
    },
  };
}
