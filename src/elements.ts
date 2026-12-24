export const escape = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", className = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

/** A button for what cannot be undone: the first click only asks. */
export function confirmButton(text: string, question: string, onConfirm: () => unknown) {
  const button = element("button", text, "danger-btn");
  button.type = "button";
  let asked = false;
  const reset = () => {
    asked = false;
    button.textContent = text;
  };
  button.addEventListener("click", () => {
    if (asked) {
      reset();
      return onConfirm();
    }
    asked = true;
    button.textContent = question;
  });
  button.addEventListener("blur", reset);
  return button;
}
