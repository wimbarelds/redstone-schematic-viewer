import "./style.css";
import { RAILS } from "./carts";
import { FRAMES, frameOf } from "./frames";
import { enableCopy } from "./help";
import { inventoryHtml, isItem, itemIcons } from "./items";
import { layout, type PlacedBlock, type Vec } from "./blocks";
import { KINDS, parse, type Schematic } from "./parser";
import { createPicker } from "./picker";
import { isBlock, loadResources } from "./resources";
import { createTooltip } from "./tooltip";
import { Viewer } from "./viewer";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const source = $<HTMLTextAreaElement>("source");

const escape = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

async function start() {
  const resources = await loadResources();
  const itemIcon = itemIcons(resources);
  let model: Schematic;
  let blocks: PlacedBlock[] = [];

  const viewer = new Viewer($<HTMLCanvasElement>("canvas"), resources, placeOverlay);
  const icons = document.createElement("canvas");
  icons.style.cssText = "position:fixed;left:-200px;width:80px;height:80px";
  icons.width = icons.height = 80;
  document.body.append(icons);
  const iconViewer = new Viewer(icons, resources);
  const iconCache = new Map<string, string>();

  const centre = ([x, y, z]: Vec): Vec => [x + 0.5, y + 0.5, z + 0.5];

  /** Dust and rails are infinitely thin, so seen exactly side-on they are drawn by hand. */
  function thinLines() {
    if (!viewer.flat || model.view !== "side") return "";
    const line = (from: Vec, to: Vec, stroke?: string) => {
      const [x1, y1] = viewer.project(from);
      const [x2, y2] = viewer.project(to);
      return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"${stroke ? ` stroke="${stroke}"` : ""}/>`;
    };
    const lines = blocks
      .filter((b) => b.id === "redstone_wire")
      .map(({ pos: [x, y, z], properties: { west, east, power } }) => {
        // The same shade of red as the game's, brighter with more power.
        const red = +power ? 0.4 + (+power / 15) * 0.6 : 0.3;
        const colour = `rgb(${Math.round(red * 255)} 0 0)`;
        const floor = y + 0.04;
        const from = west === "none" ? x + 0.3 : x;
        const to = east === "none" ? x + 0.7 : x + 1;
        let svg = line([from, floor, z + 0.5], [to, floor, z + 0.5], colour);
        if (west === "up") svg += line([x + 0.04, y, z + 0.5], [x + 0.04, y + 1, z + 0.5], colour);
        if (east === "up") svg += line([x + 0.96, y, z + 0.5], [x + 0.96, y + 1, z + 0.5], colour);
        return svg;
      });
    const rails = blocks.flatMap(({ pos: [x, y, z], id, properties }) => {
      const rail = properties.rail ?? id;
      if (!RAILS.has(rail)) return [];
      const { shape } = properties;
      // A rail running towards or away from the viewer is only a stub.
      const [from, to] = shape === "north_south" ? [x + 0.2, x + 0.8] : [x, x + 1];
      const rise = shape === "ascending_east" ? 1 : shape === "ascending_west" ? -1 : 0;
      const low = y + 0.06;
      return `<g class="${rail}">${line(
        [from, low + (rise < 0 ? 1 : 0), z + 0.5],
        [to, low + (rise > 0 ? 1 : 0), z + 0.5],
      )}</g>`;
    });
    return `<svg class="thin"><g class="redstone_wire">${lines.join("")}</g>${rails.join("")}</svg>`;
  }

  function placeOverlay() {
    const show = $<HTMLInputElement>("badges").checked;
    const badges = !show
      ? ""
      : blocks
          .filter((b) => b.cell.notes.length)
          .map((b) => {
            const [x, y] = viewer.project(centre(b.pos));
            return `<span class="badge" style="left:${x}px;top:${y}px">${b.cell.notes.join(",")}</span>`;
          })
          .join("");
    $("overlay").innerHTML = thinLines() + badges;
  }

  /** Marks the entries in the notes list that belong to the hovered block. */
  function highlightNotes(numbers: number[]) {
    for (const node of $("notes").querySelectorAll<HTMLElement>("[data-note]"))
      node.classList.toggle("active", numbers.includes(Number(node.dataset.note)));
  }

  function icon(id: string) {
    let url = iconCache.get(id);
    if (!url) {
      // Lay out a one-block schematic facing east (or up) to get a representative block state.
      if (FRAMES.has(id)) resources.addFrame(id, "");
      const dirs = KINDS[id]?.dirs ?? "";
      const dir = ["redstone_torch", "lever", "stone_button"].includes(id)
        ? "u"
        : dirs.includes("e")
          ? "e"
          : "";
      const sample = layout({
        ...model,
        view: "side",
        rows: [[{ id, dir, setting: "", notes: [], token: "" }]],
      }).blocks[0];
      url = iconViewer.snapshot(sample.id, sample.properties);
      iconCache.set(id, url);
    }
    return url;
  }

  const tooltip = createTooltip();

  /** Shows a block's notes and their inventories next to it, clear of its outline. */
  function showNotes(block: PlacedBlock, event: PointerEvent) {
    const html = block.cell.notes
      .map((n) => {
        const { text, inventory } = model.notes.get(n) ?? { text: "(not described)" };
        const words = text ? `<div class="text"><b>${n}</b> ${escape(text)}</div>` : "";
        return words + (inventory ? inventoryHtml(inventory, itemIcon) : "");
      })
      .join("");
    if (!html) return tooltip.hide();
    const [x, y, z] = block.pos;
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) =>
      viewer.project([x + (i & 1), y + ((i >> 1) & 1), z + (i >> 2)]),
    );
    const xs = corners.map(([px]) => px);
    const ys = corners.map(([, py]) => py);
    const { left, top } = canvas.getBoundingClientRect();
    const outline = {
      left: left + Math.min(...xs),
      right: left + Math.max(...xs),
      top: top + Math.min(...ys),
      bottom: top + Math.max(...ys),
    };
    tooltip.show(html, outline, event.clientX, event.clientY);
  }

  function update() {
    tooltip.hide();
    model = parse(source.value, isBlock, isItem);
    // Frames hold an item each, so each pairing needs its own model before the blocks are laid out.
    for (const cell of model.rows.flat()) {
      const frame = cell && frameOf(cell);
      if (frame && !resources.addFrame(frame.id, frame.item))
        model.warnings.push(`${frame.item} has no flat texture, so its frame is drawn empty.`);
    }
    const scene = layout(model);
    blocks = scene.blocks;
    viewer.setBlocks(scene.size, model.view, blocks);

    $("messages").innerHTML =
      model.errors.map((m) => `<div class="error">${escape(m)}</div>`).join("") +
      model.warnings.map((m) => `<div class="warn">${escape(m)}</div>`).join("");
    $("legend").innerHTML = [...model.legend]
      .map(
        ([symbol, id]) =>
          `<div class="entry"><img alt="" src="${icon(id)}"><code>${escape(symbol)}</code><span>${id}</span></div>`,
      )
      .join("");
    $("notes").innerHTML = [...model.notes]
      .sort((a, b) => a[0] - b[0])
      .map(([n, { text, inventory }]) => {
        const slots = inventory ? inventoryHtml(inventory, itemIcon) : "";
        return `<b data-note="${n}">${n}</b><div data-note="${n}">${slots}${escape(text)}</div>`;
      })
      .join("");
    $("notes-title").hidden = !model.notes.size;
  }

  // Hovering outlines the front-most block under the pointer and describes it.
  const hint = "Hover over a block for details.";
  const canvas = $("canvas");
  canvas.addEventListener("pointermove", (event) => {
    if (event.buttons) return tooltip.hide();
    const positions = blocks.map((block) => block.pos);
    const block = blocks[viewer.pick(event.offsetX, event.offsetY, positions)];
    viewer.highlight(block?.pos ?? null);
    highlightNotes(block?.cell.notes ?? []);
    if (block) showNotes(block, event);
    else tooltip.hide();
    if (!block) return void ($("info").textContent = hint);
    const state = Object.entries(block.properties)
      .map(([k, v]) => `${k}=${v}`)
      .join(", ");
    const notes = block.cell.notes
      .map((n) => {
        const note = model.notes.get(n);
        return ` · note ${n}: ${note ? note.text : "(not described)"}`;
      })
      .join("");
    $("info").textContent =
      `${block.cell.token} → ${block.id}${state ? ` [${state}]` : ""}${notes}`;
  });
  // Dragging and zooming move the block out from under the popup.
  for (const type of ["pointerdown", "wheel"])
    canvas.addEventListener(type, tooltip.hide, { passive: true });
  canvas.addEventListener("pointerleave", () => {
    tooltip.hide();
    viewer.highlight(null);
    highlightNotes([]);
    $("info").textContent = hint;
  });

  source.addEventListener("input", update);
  $("angle").addEventListener("click", () => viewer.reset());
  $("flat").addEventListener("click", (event) => {
    viewer.setFlat(!viewer.flat);
    (event.currentTarget as HTMLElement).ariaPressed = String(viewer.flat);
    $("controls").textContent = viewer.flat
      ? "2D: drag to pan, scroll to zoom"
      : "Drag to orbit, right-drag or shift-drag to pan, scroll to zoom";
  });
  $("badges").addEventListener("change", () => viewer.draw());

  $("info").textContent = hint;
  viewer.enableControls();
  createPicker((entry) => {
    source.value = entry.text;
    update();
    viewer.reset();
  });
}

enableCopy($("help"), $<HTMLButtonElement>("copy-help"));

start().catch((error: Error) => {
  console.error(error);
  $("info").textContent = error.message;
});
