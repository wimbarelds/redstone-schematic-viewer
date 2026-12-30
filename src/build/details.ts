// The card of the part that is selected, beside the scene: its name, where it is, and what else is set about it.
import { tip } from "../ui/tips";
import type { DocumentNode, ParamDeclNode } from "../language/ast";
import { setInsertOption, setInsertParam } from "../language/ast-edit";
import { evalExpr, type Value } from "../language/expr";
import { make } from "../ui/elements";
import { conditionOf, renameItem } from "./edits";
import {
  hasKey,
  optionOf,
  readDegrees,
  readFlips,
  readLock,
  readRepeats,
  writeRepeats,
} from "./options";
import type { PartNode } from "./parts-model";
import { iconOf, KIND_NAMES } from "./tree";

export interface DetailsActions {
  text: () => string;
  doc: () => DocumentNode;
  /** Changes the text, and keeps the part selected. */
  apply: (text: string) => void;
  /** The part is locked or unlocked in the text now, which goes before what was chosen in the list. */
  onLock: (node: PartNode, locked: boolean) => void;
  /** What there is to do with the part besides changing it. */
  buttons: (node: PartNode) => HTMLElement[];
  /** Which copy is on show, with buttons for the others. */
  copies: (node: PartNode) => HTMLElement | undefined;
  /** The schematic that an import comes from. */
  resolve: (path: string) => DocumentNode | undefined;
  /** What the parameters of an import are now. */
  paramsOf: (node: PartNode) => Record<string, Value>;
}

const AXES = ["x", "y", "z"] as const;

/** Runs when the field is left or with Enter, and only if there is something else in it. Escape puts back what was there. */
export function commits(input: HTMLInputElement, change: (value: string) => void) {
  const before = input.value;
  input.addEventListener("change", () => {
    const value = input.value.trim();
    if (value !== before) change(value);
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") input.blur();
    if (event.key !== "Escape") return;
    event.stopPropagation();
    input.value = before;
    input.blur();
  });
  return input;
}

/** A field with its name before it. */
export const field = (label: string, ...control: Array<HTMLElement | string | undefined>) =>
  make("div", { class: "field" }, make("span", {}, label), make("div", {}, ...control));

/** A choice out of a few. */
export const segments = (
  label: string,
  options: Array<{ text: string; pressed: boolean; run: () => void }>,
) =>
  make(
    "div",
    { class: "segments", role: "group", "aria-label": label },
    ...options.map(({ text, pressed, run }) =>
      make("button", { type: "button", "aria-pressed": pressed, click: run }, text),
    ),
  );

const written = (value: Value): string =>
  typeof value === "string" || typeof value === "number" || typeof value === "boolean"
    ? String(value)
    : "";

export function createDetails(box: HTMLElement, cb: DetailsActions) {
  let had = "";

  /** Three numbers, or formulas, one for each axis. */
  function axes(label: string, values: string[], change: (values: string[]) => void, min?: number) {
    return make(
      "div",
      { class: "axes" },
      ...AXES.map((axis, i) => {
        const isNumber = /^-?\d+$/.test(values[i]);
        const input = make("input", {
          type: isNumber ? "number" : "text",
          value: values[i],
          min,
          "aria-label": `${label} ${axis}`,
          ...tip(isNumber ? "" : values[i]),
        });
        commits(input, (value) => {
          if (value) change(values.with(i, value));
        });
        return make("label", { class: axis }, make("b", {}, axis), input);
      }),
    );
  }

  function formula(label: string, value: string, change: (value: string) => void) {
    const input = make("input", { type: "text", class: "code", value, "aria-label": label });
    return commits(input, (next) => {
      if (next) change(next);
    });
  }

  function draw(node: PartNode) {
    const text = cb.text();
    const { item, owner } = node;
    const rows: HTMLElement[] = [];
    const set = (key: string, value: string | null) => {
      if (item) cb.apply(setInsertOption(cb.text(), item, key, value));
    };
    if (item) {
      const target = item.kind === "insert" ? text.slice(...spanOf(item.target)) : undefined;
      const name = make("input", {
        type: "text",
        value: item.label?.text ?? "",
        placeholder: target?.replaceAll('"', "") ?? "No name",
        "aria-label": "Name",
      });
      rows.push(
        field(
          "Name",
          commits(name, (value) => cb.apply(renameItem(cb.text(), item, value))),
        ),
      );

      if (item.when) rows.push(field("Only if", make("code", {}, conditionOf(text, item.when))));

      const at = optionOf(item.options, "at");
      const setAt = (list: string[]) => set("at", `[${list.join(", ")}]`);
      const isStacked = hasKey(owner?.options, "stack");
      if (at?.kind === "array" && at.elements.length === 3)
        rows.push(field("Position", axes("Position", at.elements.map(textOf), setAt)));
      else if (at)
        rows.push(
          field(
            "Position",
            formula("Position", textOf(at), (v) => set("at", v)),
          ),
        );
      else if (isStacked)
        rows.push(field("Position", make("span", { class: "muted" }, "After the part before it")));
      else rows.push(field("Position", axes("Position", ["0", "0", "0"], setAt)));

      const rotate = optionOf(item.options, "rotate");
      const degrees = readDegrees(rotate);
      rows.push(
        field(
          "Turn",
          degrees === undefined
            ? formula("Turn", textOf(rotate!), (v) => set("rotate", v))
            : segments(
                "Turn",
                [0, 90, 180, 270].map((turn) => ({
                  text: `${turn}°`,
                  pressed: turn === degrees,
                  run: () => set("rotate", turn ? `${turn}cw` : null),
                })),
              ),
        ),
      );
      const flip = optionOf(item.options, "flip");
      const flips = readFlips(flip);
      rows.push(
        field(
          "Mirror",
          !flips
            ? formula("Mirror", textOf(flip!), (v) => set("flip", v))
            : segments(
                "Mirror",
                (["x", "z"] as const).map((axis) => ({
                  text: `Along ${axis}`,
                  pressed: flips.has(axis),
                  run: () => {
                    const next = (["x", "z"] as const).filter(
                      (one) => (one === axis) !== flips.has(one),
                    );
                    set("flip", next.length > 1 ? `[${next.join(", ")}]` : (next[0] ?? null));
                  },
                })),
              ),
        ),
      );
      const repeat = optionOf(item.options, "repeat");
      const repeats = readRepeats(repeat);
      rows.push(
        field(
          "Repeat",
          repeats
            ? axes(
                "Repeat",
                AXES.map((axis) => String(repeats[axis])),
                (list) => {
                  const [x, y, z] = list.map((n) => Math.max(1, Math.round(Number(n)) || 1));
                  set("repeat", writeRepeats({ x, y, z }));
                },
                1,
              )
            : formula("Repeat", textOf(repeat!), (v) => set("repeat", v)),
        ),
      );
      const { locked, usual } = readLock(item, node.defines);
      const lock = make("input", {
        type: "checkbox",
        "aria-label": "Locked",
        ...tip("The pointer goes through it, to what is behind"),
      });
      lock.checked = locked === true;
      lock.addEventListener("change", () => {
        set("locked", lock.checked === usual ? null : String(lock.checked));
        cb.onLock(node, lock.checked);
      });
      rows.push(
        field(
          "Locked",
          locked === undefined
            ? formula("Locked", textOf(optionOf(item.options, "locked")!), (v) => set("locked", v))
            : lock,
        ),
      );
      const params = paramsFor(node);
      if (item.kind === "insert" && params.length) {
        const now = cb.paramsOf(node);
        rows.push(make("h3", {}, "Parameters"));
        for (const { name: param, defaultValue } of params) {
          const usual = valueOf(defaultValue);
          const value = Object.hasOwn(now, param) ? now[param] : usual;
          const label = param.replaceAll("-", " ");
          const change = (next: string) => cb.apply(setInsertParam(cb.text(), item, param, next));
          const isNumber = typeof usual === "number";
          const input = make("input", {
            type: typeof usual === "boolean" ? "checkbox" : isNumber ? "number" : "text",
            value: written(value),
            "aria-label": label,
          });
          if (typeof usual === "boolean") {
            input.checked = value === true;
            input.addEventListener("change", () => change(String(input.checked)));
          } else
            commits(input, (next) =>
              change(isNumber ? String(Number(next) || 0) : JSON.stringify(next)),
            );
          const isPlain = !Array.isArray(usual) && written(usual) !== "";
          rows.push(
            field(
              label,
              isPlain || usual === ""
                ? input
                : make("span", { class: "muted" }, "Can be changed in the text"),
            ),
          );
        }
      }
      rows.push(overlap(node, set));
    }

    const size = node.children.length;
    const info =
      node.kind === "import"
        ? node.from
        : node.kind === "layers"
          ? `${node.layers?.length} of the layers of ${node.parent?.label}`
          : size
            ? `${KIND_NAMES[node.kind]} with ${size} part${size > 1 ? "s" : ""}`
            : KIND_NAMES[node.kind];
    box.replaceChildren(
      make(
        "header",
        {},
        iconOf(node),
        make("div", {}, make("h2", {}, node.label), make("small", { class: "muted" }, info)),
      ),
      ...[cb.copies(node)].filter((one) => one !== undefined),
      make("div", { class: "details-buttons" }, ...cb.buttons(node)),
      make("div", { class: "fields" }, ...rows),
    );

    function textOf({ span }: { span: { start: number; end: number } }) {
      return text.slice(span.start, span.end);
    }
  }
  const spanOf = ({ span }: { span: { start: number; end: number } }) =>
    [span.start, span.end] as const;

  function valueOf(node: ParamDeclNode["defaultValue"]): Value {
    try {
      return evalExpr(node, { vars: {} });
    } catch {
      // It depends on something else, so it can only be changed in the text.
      return [];
    }
  }

  function paramsFor({ from, defines }: PartNode): ParamDeclNode[] {
    if (from) return cb.resolve(from)?.params ?? [];
    return defines && defines.kind !== "slice" ? (defines.params ?? []) : [];
  }

  /** Only of use where parts are in each other's way, so that is folded away. */
  function overlap({ item }: PartNode, set: (key: string, value: string | null) => void) {
    const word = (key: string, usual: string) => {
      const node = optionOf(item!.options, key);
      return node?.kind === "ident" ? node.name : node?.kind === "string" ? node.value : usual;
    };
    const choose = (key: string, label: string, usual: string, options: Record<string, string>) => {
      const now = word(key, usual);
      const select = make(
        "select",
        { "aria-label": label },
        ...Object.entries(options).map(([value, name]) =>
          make("option", { value, selected: value === now }, name),
        ),
      );
      select.addEventListener("change", () =>
        set(key, select.value === usual ? null : select.value),
      );
      return field(label, select);
    };
    const isSet = hasKey(item!.options, "overlap") || hasKey(item!.options, "overlap-mode");
    return make(
      "details",
      { open: isSet },
      make("summary", {}, "Overlap"),
      choose("overlap", "With others", "error", {
        error: "Is a mistake",
        replace: "Replaces them",
        keep: "Keeps them",
      }),
      choose("overlap-mode", "Counts", "bounding-box", {
        "bounding-box": "The whole box",
        "non-air": "Only its blocks",
      }),
    );
  }

  return {
    /** Shows a part, or nothing. `version` changes with everything that can be different about it. */
    render(node: PartNode | undefined, version: string) {
      box.hidden = !node;
      const key = node ? `${version}|${node.path}` : "";
      if (key === had) return;
      had = key;
      if (!node) return box.replaceChildren();
      const label = document.activeElement?.closest("#part-details [aria-label]")?.ariaLabel;
      const text = document.activeElement?.textContent;
      draw(node);
      // What was being changed keeps the focus, for the next step.
      if (!label) return;
      const same = [...box.querySelectorAll<HTMLElement>("input, select, button")].find(
        (one) =>
          one.closest("[aria-label]")?.ariaLabel === label &&
          (one.localName !== "button" || one.textContent === text),
      );
      same?.focus({ preventScroll: true });
    },
  };
}
