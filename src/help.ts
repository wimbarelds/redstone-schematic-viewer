// The help dialog is written in index.html. Its Markdown is made from it, so the two cannot differ.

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
