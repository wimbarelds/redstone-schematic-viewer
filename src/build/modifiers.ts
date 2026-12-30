// What can be set about the blocks in the selected cells: which way they face, their delay or mode, and their notes.
import { tip } from "../ui/tips";
import {
  applyCellProperty,
  getBlockPropertyGroups,
  heldItem,
  parseRawCellToken,
  readCellProperties,
  splitRider,
  withHeldItem,
  type PropertySpec,
} from "../language/cell-props";
import type { Plane } from "../language/ast";
import { FRAMES } from "../minecraft/models/frames";
import type { BlockstateSchema } from "../minecraft/resources";
import { readItem, writeItem } from "../minecraft/titles";
import { drawing, make } from "../ui/elements";
import { commits, field, segments } from "./details";
import { readCell, writeCell, type GridCell } from "./edits";
import { noteBadge, type NoteChoice } from "./note-dialog";
import { SAY, WAYS, type Way } from "./slice-scene";

export interface ChosenCell extends GridCell {
  symbol?: string;
  /** The block that the symbol stands for, if that is known. */
  id?: string;
  /** What shares the cell, after a "+": an item frame, a minecart or a mob. */
  rider?: Written;
}

interface Written {
  id: string;
  token: string;
}
/** Changes the blocks that a control is for. */
type Change = (next: (one: Written) => string) => void;

interface Options {
  schemaOf: (id: string) => BlockstateSchema;
  icon: (id: string) => string;
  titleOf: (id: string) => string;
  itemIcon: (id: string, potion?: string) => string;
  say: (text: string) => void;
  /** Changes each of the cells that are selected. */
  onChange: (change: (cell: ChosenCell) => GridCell) => void;
  /** Asks for a note to add to them. */
  onAddNote: (at: HTMLElement) => void;
}

const CROSS = "M7 7l10 10M17 7 7 17";
/** How dust, walls and so on are joined to what is next to them, which follows by itself unless it is written. */
const JOINS = new Set(["north", "east", "south", "west", "up", "down"]);
const PAD: Array<[way: Way, area: string, arrow: string]> = [
  ["up", "1 / 2", "M12 19V5M6 11l6-6 6 6"],
  ["left", "2 / 1", "M19 12H5M11 6l-6 6 6 6"],
  ["right", "2 / 3", "M5 12h14M13 6l6 6-6 6"],
  ["down", "3 / 2", "M12 5v14M6 13l6 6 6-6"],
];
const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const plain = (text: string) => cap(text.replaceAll("_", " "));

export const wayOf = (plane: Plane, direction: string) =>
  (Object.keys(WAYS[plane]) as Way[]).find((way) => WAYS[plane][way] === direction);

export function createModifiers(box: HTMLElement, cb: Options) {
  const groupsOf = (id: string) => getBlockPropertyGroups(id, cb.schemaOf(id));
  const specsOf = (id: string) => {
    const { primary, more } = groupsOf(id);
    return [...primary, ...more];
  };
  const has = (id: string, name: string) => specsOf(id).some((spec) => spec.name === name);
  let had = "";

  const joined = (base: string, rider?: string) =>
    rider === undefined ? base : `${base}+${rider}`;
  const changeBlocks: Change = (next) =>
    cb.onChange(({ id, token, notes }) => {
      const [base, rider] = splitRider(token);
      return { token: id ? joined(next({ id, token: base }), rider) : token, notes };
    });
  /** Changes what shares the cells, for as far as that is of this kind. Nothing takes it off. */
  const changeRiders = (kind: string, next: (one: Written) => string | undefined) =>
    cb.onChange(({ token, rider, notes }) => ({
      token: rider?.id === kind ? joined(splitRider(token)[0], next(rider)) : token,
      notes,
    }));

  function control(spec: PropertySpec, known: Written[], plane: Plane, change: Change) {
    const { name, values, defaultValue } = spec;
    const set = (name: string, value: string) =>
      change(({ id, token }) =>
        has(id, name) ? applyCellProperty(id, token, cb.schemaOf(id), name, value) : token,
      );
    if (JOINS.has(name)) {
      const raw = known.map(({ id, token }) => parseRawCellToken(id, token).rawProps[name] ?? "");
      const one = raw.every((value) => value === raw[0]) ? raw[0] : undefined;
      const options = values.filter(({ value }) => value !== defaultValue);
      const label = name === "up" || name === "down" ? cap(name) : `To the ${name}`;
      return field(
        label,
        segments(label, [
          { text: "By itself", pressed: one === "", run: () => set(name, defaultValue) },
          ...options.map(({ value }) => ({
            text: value === "true" ? "Joined" : plain(value),
            pressed: one === value,
            run: () => set(name, value),
          })),
        ]),
      );
    }
    const all = new Set(
      known.map(({ id, token }) => readCellProperties(id, token, cb.schemaOf(id))[name]),
    );
    const now = all.size === 1 ? ([...all][0] ?? defaultValue) : undefined;
    const label = plain(name);
    const options = values.map(({ value }) => value);
    const different = now === undefined && make("small", { class: "muted" }, "Different");
    if (options.length > 1 && options.every((value) => JOINS.has(value))) {
      const button = (way: Way, ...inside: Array<Node | string>) => {
        const direction = WAYS[plane][way];
        const title = `${cap(direction)}, ${SAY[way]}`;
        return make(
          "button",
          {
            type: "button",
            ...tip(title),
            "aria-label": title,
            "aria-pressed": now === direction,
            disabled: !options.includes(direction),
            click: () => set(name, direction),
          },
          ...inside,
        );
      };
      const pad = PAD.map(([way, area, arrow]) => {
        const one = button(way, drawing(arrow));
        one.style.gridArea = area;
        return one;
      });
      const depth = [button("to", "Towards you"), button("from", "Away from you")];
      return field(
        label,
        make(
          "div",
          { class: "directions", role: "group", "aria-label": label },
          make("div", { class: "direction-pad" }, ...pad),
          make("div", { class: "direction-depth" }, ...depth, different),
        ),
      );
    }
    if (options.length === 2 && options.includes("true")) {
      const input = make("input", { type: "checkbox", "aria-label": label });
      input.checked = now === "true";
      input.indeterminate = now === undefined;
      input.addEventListener("change", () => set(name, String(input.checked)));
      return field(label, input);
    }
    if (options.length <= 5)
      return field(
        label,
        segments(
          label,
          options.map((value) => ({
            text: plain(value),
            pressed: value === now,
            run: () => set(name, value),
          })),
        ),
        different || undefined,
      );
    const select = make(
      "select",
      { "aria-label": label },
      now === undefined && make("option", { selected: true, disabled: true }, "Different"),
      ...options.map((value) => make("option", { value, selected: value === now }, plain(value))),
    );
    select.addEventListener("change", () => set(name, select.value));
    return field(label, select);
  }

  /** What is in item frames. */
  function itemField(known: Written[], change: Change) {
    const all = new Set(known.map(({ token }) => heldItem(token)));
    const now = all.size === 1 ? [...all][0]! : "";
    const item = readItem(now);
    const input = make("input", {
      type: "text",
      class: "code",
      value: now,
      placeholder: all.size > 1 ? "Different" : "Empty",
      spellcheck: "false",
      "aria-label": "Item",
      ...tip("The id or the name of an item"),
    });
    commits(input, (value) => {
      // A formula, such as {item}, stays as it is.
      const next = !value || value.startsWith("{") ? value : readItem(value);
      if (typeof next === "string" && next !== value) {
        input.value = now;
        return cb.say(next);
      }
      const held = typeof next === "string" ? next : writeItem(next);
      change(({ id, token }) => (FRAMES.has(id) ? withHeldItem(token, held) : token));
    });
    return field(
      "Item",
      typeof item === "string"
        ? undefined
        : make("img", { class: "held", src: cb.itemIcon(item.id, item.potion), alt: "" }),
      input,
    );
  }

  /** What shares the cells with their blocks: one section for each kind. */
  function riderSections(cells: ChosenCell[], plane: Plane) {
    const all = cells.flatMap(({ rider }) => rider ?? []);
    return [...new Set(all.map(({ id }) => id))].map((kind) => {
      const same = all.filter(({ id }) => id === kind);
      const title = cb.titleOf(kind);
      const change: Change = (next) => changeRiders(kind, next);
      const label = `Remove the ${title.toLowerCase()}`;
      return make(
        "section",
        { "aria-label": title },
        make(
          "header",
          {},
          make("img", { src: cb.icon(kind), alt: "" }),
          make("h3", {}, (same.length > 1 ? `${same.length} × ` : "") + title),
          make(
            "button",
            {
              type: "button",
              class: "take-off",
              ...tip(label),
              "aria-label": label,
              click: () => changeRiders(kind, () => undefined),
            },
            drawing(CROSS),
          ),
        ),
        make(
          "div",
          { class: "fields" },
          ...specsOf(kind).map((spec) => control(spec, same, plane, change)),
          FRAMES.has(kind) && itemField(same, change),
        ),
      );
    });
  }

  /** The notes of the cells, each with a button to take it off, and one to add another. */
  function notesField(cells: ChosenCell[], notes: NoteChoice[]) {
    const numbers = [...new Set(cells.flatMap((cell) => cell.notes))].sort((a, b) => a - b);
    const rows = numbers.map((number) => {
      const isOnAll = cells.every((cell) => cell.notes.includes(number));
      const label = `Remove note ${number}`;
      return make(
        "li",
        {},
        noteBadge(number),
        make(
          "span",
          {},
          notes.find((note) => note.number === number)?.text ?? "(not described)",
          !isOnAll && make("small", { class: "muted" }, "On some of them"),
        ),
        make(
          "button",
          {
            type: "button",
            ...tip(label),
            "aria-label": label,
            click: () =>
              cb.onChange(({ token, notes: all }) => ({
                token,
                notes: all.filter((one) => one !== number),
              })),
          },
          drawing(CROSS),
        ),
      );
    });
    const add = make(
      "button",
      {
        type: "button",
        class: "note-add",
        "aria-label": "Add a note",
        click: () => cb.onAddNote(add),
      },
      "Add",
    );
    return field(
      "Notes",
      make(
        "div",
        { class: "cell-notes" },
        rows.length ? make("ul", {}, ...rows) : make("em", { class: "muted" }, "None"),
        add,
      ),
    );
  }

  function draw(cells: ChosenCell[], plane: Plane, notes: NoteChoice[]) {
    if (!cells.length)
      return box.replaceChildren(
        make(
          "p",
          { class: "muted" },
          "Select cells, then pick a block for them. Drag, Shift and Ctrl select more than one. Drag what is selected to move it.",
        ),
      );
    const full = cells.filter(({ symbol }) => symbol);
    const kinds = [...new Map(full.map((cell) => [cell.id ?? cell.symbol, cell])).values()];
    const count = full.length > 1 ? `${full.length} × ` : "";
    const title = !full.length
      ? cells.length > 1
        ? `${cells.length} empty cells`
        : "Empty cell"
      : kinds.length === 1
        ? count + (kinds[0].id ? cb.titleOf(kinds[0].id) : kinds[0].symbol)
        : `${full.length} blocks of ${kinds.length} kinds`;
    const icons = kinds
      .slice(0, 4)
      .map(({ id }) => id && make("img", { src: cb.icon(id), alt: "" }));
    // What shares the cells comes further down, and that can be out of view.
    const sharing = [...new Set(full.flatMap(({ rider }) => (rider ? cb.titleOf(rider.id) : [])))];
    const header = make(
      "header",
      {},
      ...icons,
      make(
        "h3",
        {},
        title,
        sharing.length > 0 &&
          make("small", { class: "muted" }, ` with ${sharing.join(", ").toLowerCase()}`),
      ),
    );
    if (!full.length)
      return box.replaceChildren(
        header,
        make("p", { class: "muted" }, "Pick a block to put here."),
      );

    const isKnown = full.every(({ id }) => id);
    const shared = (list: PropertySpec[]) =>
      isKnown ? list.filter(({ name }) => kinds.every(({ id }) => has(id!, name))) : [];
    const groups = isKnown ? groupsOf(kinds[0].id!) : { primary: [], more: [] };
    const main = shared(groups.primary).filter(({ name }) => !JOINS.has(name));
    const rest = shared([...groups.primary, ...groups.more]).filter((one) => !main.includes(one));
    const blocks = full.flatMap(({ id, token }) => (id ? { id, token: splitRider(token)[0] } : []));
    const own = main.map((spec) => control(spec, blocks, plane, changeBlocks));
    if (isKnown && kinds.every(({ id }) => FRAMES.has(id!)))
      own.push(itemField(blocks, changeBlocks));
    const riders = riderSections(full, plane);

    // What is set about a block goes next to it, so before what shares its cell.
    const isShared = riders.length > 0;
    const fields = [...(isShared ? [] : own), notesField(full, notes)];
    if (full.length === 1 && cells.length === 1) {
      const input = make("input", {
        type: "text",
        class: "code",
        value: writeCell(full[0]),
        spellcheck: "false",
        "aria-label": "In the text",
      });
      fields.push(
        field(
          "In the text",
          commits(input, (value) => cb.onChange(() => readCell(value))),
        ),
      );
    }
    box.replaceChildren(
      header,
      ...(isShared ? [make("div", { class: "fields" }, ...own), ...riders] : []),
      make("div", { class: "fields" }, ...fields),
      ...(rest.length
        ? [
            make(
              "details",
              {},
              make("summary", {}, "More"),
              make(
                "div",
                { class: "fields" },
                ...rest.map((spec) => control(spec, blocks, plane, changeBlocks)),
              ),
            ),
          ]
        : []),
    );
  }

  return {
    render(cells: ChosenCell[], plane: Plane, notes: NoteChoice[]) {
      const key = JSON.stringify([cells, plane, notes]);
      if (key === had) return;
      had = key;
      const active = document.activeElement as HTMLElement | null;
      const isInside = active && box.contains(active);
      const [label, text] = [active?.closest("[aria-label]")?.ariaLabel, active?.textContent];
      const section = active?.closest("section")?.ariaLabel;
      const isOpen = box.querySelector("details")?.open;
      draw(cells, plane, notes);
      const details = box.querySelector("details");
      if (details && isOpen) details.open = true;
      if (!isInside) return;
      const same = [...box.querySelectorAll<HTMLElement>("button, input, select")].find(
        (one) =>
          one.closest("[aria-label]")?.ariaLabel === label &&
          one.closest("section")?.ariaLabel === section &&
          (one.localName !== "button" || one.textContent === text),
      );
      // A note that was taken off is gone, with its button.
      (same ?? box.querySelector<HTMLElement>(".note-add"))?.focus({ preventScroll: true });
    },
  };
}
