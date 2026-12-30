import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { placeTip, tipHtml } from "./tips";

const VIEW = { width: 1000, height: 600 };
const SIZE = { width: 120, height: 30 };
const box = (left: number, top: number, width: number, height: number) => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
});

describe("placeTip", () => {
  it("goes above the middle of a button", () => {
    expect(placeTip(box(400, 300, 40, 30), SIZE, VIEW)).toEqual({ left: 360, top: 263 });
  });
  it("goes below one at the top of the window, and stays in it", () => {
    expect(placeTip(box(960, 5, 30, 30), SIZE, VIEW)).toEqual({ left: 873, top: 42 });
  });
  it("goes to the side for buttons that are below each other", () => {
    const at = placeTip(box(900, 100, 34, 34), SIZE, VIEW, undefined, "left");
    expect(at).toEqual({ left: 773, top: 102 });
  });
  it("stays with the pointer along a divider", () => {
    const at = { x: 303, y: 450 };
    expect(placeTip(box(300, 50, 6, 540), SIZE, VIEW, at)).toEqual({ left: 313, top: 435 });
  });
});

it("writes tips as HTML", () => {
  expect(tipHtml('Say "hi"', { keys: "F" })).toBe('data-tip="Say &#34;hi&#34;" data-keys="F"');
});

it("has no tooltips of the browser itself", () => {
  const files = readdirSync("src", { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
    .map((name) => `src/${name}`);
  const used = ["index.html", ...files].filter((name) =>
    /\stitle="/.test(readFileSync(name, "utf8")),
  );
  expect(used).toEqual([]);
});
