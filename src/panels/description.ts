// The description of a schematic: plain text with paragraphs, and lists for things such as steps.

export type DescriptionPart =
  | { kind: "text"; text: string }
  | { kind: "bullets" | "steps"; items: string[] };

/**
 * Splits a description into paragraphs and lists. Lines that follow each other are one paragraph, a
 * blank line starts the next. `- ` and `1. ` start a list item, which goes on over indented lines.
 */
export function readDescription(source: string): DescriptionPart[] {
  const parts: DescriptionPart[] = [];
  let open = false;
  for (const line of source.split("\n")) {
    const text = line.trim();
    const last = parts.at(-1);
    const item = text.match(/^(-|\d+\.)\s+(.+)$/);
    if (!text) {
      open = false;
    } else if (item) {
      const kind = item[1] === "-" ? "bullets" : "steps";
      if (last?.kind === kind) last.items.push(item[2]);
      else parts.push({ kind, items: [item[2]] });
      open = true;
    } else if (open && last?.kind === "text") {
      last.text += ` ${text}`;
    } else if (open && last && last.kind !== "text" && /^\s/.test(line)) {
      last.items[last.items.length - 1] += ` ${text}`;
    } else {
      parts.push({ kind: "text", text });
      open = true;
    }
  }
  return parts;
}
