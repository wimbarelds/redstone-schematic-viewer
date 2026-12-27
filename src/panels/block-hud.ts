// What is known about a block, as lines in the corner of the scene like the MiniHUD mod shows them.
import type { PlacedBlock } from "../minecraft/blocks";
import { materialName } from "../minecraft/materials";

export interface HudLine {
  label?: string;
  value: string;
  /** What kind of value it is, which has its own colour. */
  kind?: "true" | "false" | "number" | "direction";
}

const DIRECTIONS = new Set(["north", "east", "south", "west", "up", "down"]);

function kindOf(value: string): HudLine["kind"] {
  if (value === "true" || value === "false") return value;
  if (/^\d+$/.test(value)) return "number";
  return DIRECTIONS.has(value) ? "direction" : undefined;
}

/** `component` is what the block is part of, if that matters. */
export function describeBlock(block: PlacedBlock, component?: string): HudLine[] {
  const { id, pos, cell, properties } = block;
  const lines: HudLine[] = [
    { value: materialName(id) },
    { value: `minecraft:${id}` },
    { label: "XYZ", value: pos.join(" / ") },
  ];
  if (component) lines.push({ label: "Component", value: component });
  // Blocks can also be written out in full, which would only repeat the name.
  if (cell.token && cell.token !== id) lines.push({ label: "Symbol", value: cell.token });
  for (const [label, value] of Object.entries(properties))
    lines.push({ label, value, kind: kindOf(value) });
  return lines;
}

export function showHud(node: HTMLElement, lines: HudLine[]) {
  node.replaceChildren(
    ...lines.map(({ label, value, kind }) => {
      const line = document.createElement("div");
      if (label) line.append(`${label}: `);
      const text = document.createElement("span");
      if (kind) text.className = kind;
      text.textContent = value;
      line.append(text);
      return line;
    }),
  );
}
