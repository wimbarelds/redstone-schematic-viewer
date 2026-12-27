import { expect, test } from "vite-plus/test";
import { placeTooltip } from "./tooltip";

const VIEW = { width: 1000, height: 600 };
const SIZE = { width: 200, height: 50 };
const word = (left: number, top: number) => ({ left, top, right: left + 60, bottom: top + 19 });

test("goes above what it is about", () => {
  const { left, top } = placeTooltip(word(300, 200), { x: 330, y: 210 }, SIZE, VIEW);
  expect([left, top]).toEqual([230, 140]);
});

test("stays clear of the cursor when there is no room above", () => {
  const wide = { left: 0, top: 10, right: 1000, bottom: 29 };
  const { top } = placeTooltip(wide, { x: 500, y: 25 }, SIZE, VIEW);
  expect(top).toBe(51);
});

test("goes beside a block that fills the height", () => {
  const block = { left: 300, top: -20, right: 500, bottom: 620 };
  const { left } = placeTooltip(block, { x: 480, y: 300 }, SIZE, VIEW);
  expect(left).toBe(510);
});
