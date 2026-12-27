// Text in the language as HTML, with the colours of the editor.
import {
  NO_CLASS,
  PALETTE,
  TOKEN_CLASSES,
  tokenizeSchematic,
  type TokenizeOptions,
} from "../language/highlight";
import { escape } from "./elements";

const coloured = (text: string, colour: string) =>
  `<span style="color:${colour}">${escape(text)}</span>`;

/** The text of `source` from an offset on. */
export function highlightedHtml(source: string, options: TokenizeOptions, start = 0): string {
  const { from, to, cls } = tokenizeSchematic(source, options);
  const parts: string[] = [];
  let cursor = start;
  for (let i = 0; i < cls.length; i++) {
    if (from[i] < cursor || cls[i] === NO_CLASS) continue;
    parts.push(escape(source.slice(cursor, from[i])));
    const text = source.slice(from[i], to[i]);
    // Words in capitals stand for a value to fill in, as in `{ x: N }`.
    const name = /^[A-Z]+$/.test(text) && start ? "number" : TOKEN_CLASSES[cls[i]];
    parts.push(coloured(text, PALETTE[name]));
    cursor = to[i];
  }
  return parts.join("") + escape(source.slice(cursor));
}

/** A value, as it is written after the name of a param or an option. */
export function codeHtml(value: string, options: TokenizeOptions = {}): string {
  const before = "derived:\n  x = ";
  return `<code>${highlightedHtml(before + value, options, before.length)}</code>`;
}
