// The help dialog is written in index.html. Its Markdown is made from it, so the two cannot differ.
import { isBlock } from "./resources";
import { NO_CLASS, PALETTE, TOKEN_CLASSES, tokenizeSchematic } from "./v2/highlight";
import { parseDocument } from "./v2/parser";

const escapeHtml = (text: string) =>
  text.replace(/[&<>]/g, (c) => (c === "&" ? "&amp;" : c === "<" ? "&lt;" : "&gt;"));

function renderHighlightedHtml(source: string): string {
  const doc = parseDocument(source, { isBlock });
  const tokens = tokenizeSchematic(source, { doc, isBlock });
  const parts: string[] = [];
  let cursor = 0;
  for (let i = 0; i < tokens.cls.length; i++) {
    const from = tokens.from[i]!;
    const to = tokens.to[i]!;
    const cls = tokens.cls[i]!;
    if (from < cursor || cls === NO_CLASS) continue;
    if (from > cursor) parts.push(escapeHtml(source.slice(cursor, from)));
    const color = PALETTE[TOKEN_CLASSES[cls]!];
    parts.push(`<span style="color:${color}">${escapeHtml(source.slice(from, to))}</span>`);
    cursor = to;
  }
  if (cursor < source.length) parts.push(escapeHtml(source.slice(cursor)));
  return parts.join("");
}

/** Applies the same semantic v2 syntax highlighting used by the editor to `<pre>` examples in `#help`. */
export function highlightHelpExamples(dialog: HTMLElement) {
  for (const pre of dialog.querySelectorAll("pre")) {
    const source = pre.textContent ?? "";
    if (!source.trim()) continue;
    pre.innerHTML = renderHighlightedHtml(source);
  }
}

/** Text with code spans, on one line. */
function inline(node: Node): string {
  if (node instanceof HTMLElement && node.tagName === "CODE") return `\`${node.textContent}\``;
  if (node.nodeType === Node.TEXT_NODE) return node.textContent!.replace(/\s+/g, " ");
  return [...node.childNodes].map(inline).join("");
}

function block(element: Element): string {
  const text = () => inline(element).trim();
  switch (element.tagName) {
    case "HEADER":
      return `# ${element.querySelector("h2")!.textContent!.trim()}`;
    case "H3":
      return `## ${text()}`;
    case "PRE":
      return `\`\`\`\n${element.textContent!.trim()}\n\`\`\``;
    case "UL":
      return [...element.children].map((li) => `- ${inline(li).trim()}`).join("\n");
    default:
      return text();
  }
}

export function enableCopy(dialog: HTMLElement, button: HTMLButtonElement) {
  highlightHelpExamples(dialog);
  const label = button.textContent;
  let reset = 0;
  button.addEventListener("click", async () => {
    const markdown = [...dialog.children].map(block).join("\n\n") + "\n";
    let result = "Copied";
    try {
      await navigator.clipboard.writeText(markdown);
    } catch {
      result = "Copy failed";
    }
    button.textContent = result;
    clearTimeout(reset);
    reset = window.setTimeout(() => (button.textContent = label), 1500);
  });
}
