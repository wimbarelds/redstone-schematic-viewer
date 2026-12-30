import { describe, expect, it } from "vite-plus/test";
import { caret } from "./edits";
import { createHistory } from "./history";

const at = (text: string) => ({ text, selections: [caret(text.length)] });

describe("the history of a text", () => {
  it("undoes and redoes, with what was selected", () => {
    const history = createHistory();
    expect(history.undo()).toBeUndefined();
    history.record({ text: "a", selections: [{ anchor: 0, head: 1 }] }, at("b"));
    history.record(at("b"), at("c"));
    expect(history.undo()).toEqual(at("b"));
    expect(history.undo()).toEqual({ text: "a", selections: [{ anchor: 0, head: 1 }] });
    expect(history.canUndo).toBe(false);
    expect(history.redo()).toEqual(at("b"));
    // Something else in its place, so there is nothing to go forward to.
    history.record(at("b"), at("d"));
    expect(history.canRedo).toBe(false);
  });

  it("takes typing as one step, up to a pause or another place", () => {
    const history = createHistory();
    history.record(at(""), at("a"), "insert", 0);
    history.record(at("a"), at("ab"), "insert", 400);
    history.record(at("ab"), at("abc"), "insert", 5000);
    history.record(at("abc"), at("ab"), "delete", 5100);
    expect(history.undo()).toEqual(at("abc"));
    expect(history.undo()).toEqual(at("ab"));
    expect(history.undo()).toEqual(at(""));
    const moved = createHistory();
    moved.record(at("x"), at("xy"), "insert", 0);
    moved.record(
      { text: "xy", selections: [caret(0)] },
      { text: "zxy", selections: [caret(1)] },
      "insert",
      10,
    );
    expect(moved.undo()?.text).toBe("xy");
  });

  it("leaves out what changes nothing", () => {
    const history = createHistory();
    history.record(at("a"), at("a"));
    expect(history.canUndo).toBe(false);
  });
});
