import { expect, test } from "vite-plus/test";
import { PALETTE } from "../language/highlight";
import { codeHtml } from "./code";

const span = (name: keyof typeof PALETTE, text: string) =>
  `<span style="color:${PALETTE[name]}">${text}</span>`;

test("colours what an option takes, with the words in capitals as values", () => {
  expect(codeHtml("N | { x: N }")).toBe(
    `<code>${span("number", "N")} | ${span("punct", "{")} ${span("property", "x")}${span("operator", ":")} ${span("number", "N")} ${span("punct", "}")}</code>`,
  );
  expect(codeHtml("error | keep")).toBe(
    `<code>${span("string", "error")} | ${span("string", "keep")}</code>`,
  );
});

test("shows a value as text, not as HTML", () => {
  expect(codeHtml('"<b>"')).toBe(`<code>${span("string", "&#34;&#60;b&#62;&#34;")}</code>`);
});
