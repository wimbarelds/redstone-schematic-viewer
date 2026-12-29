import { describe, expect, it } from "vite-plus/test";
import { EvalError, evalExpr, parseExpr, type Value } from "./expr";

function evaluate(input: string, vars: Record<string, Value> = {}): Value {
  const parsed = parseExpr(input);
  if (parsed.error || !parsed.node) {
    throw new Error(parsed.error?.message ?? "Failed to parse");
  }
  return evalExpr(parsed.node, { vars });
}

describe("v2 expression parser & evaluator", () => {
  it("evaluates arithmetic with operator precedence and parentheses", () => {
    expect(evaluate("5 + (3 * 4) % 5")).toBe(7);
    expect(evaluate("(2 + 3) * 4")).toBe(20);
    expect(evaluate("10 - 3 - 2")).toBe(5);
    expect(evaluate("size-x + 5", { "size-x": 4 })).toBe(9);
    expect(evaluate("size-x - 1", { "size-x": 4 })).toBe(3);
  });

  it("supports unary negation without colliding with kebab-case identifiers", () => {
    expect(evaluate("-3")).toBe(-3);
    expect(evaluate("-width", { width: 10 })).toBe(-10);
    expect(evaluate("-size-x", { "size-x": 4 })).toBe(-4);
    expect(evaluate("-(size-x + 1)", { "size-x": 4 })).toBe(-5);
    expect(evaluate("[-width, 0, -3]", { width: 5 })).toEqual([-5, 0, -3]);
  });

  it("rejects missing whitespace around binary operators and '5 -3'", () => {
    expect(parseExpr("5 -3").error?.message).toMatch(/spaces around "-"/);
    expect(parseExpr("5+3").error?.message).toMatch(/whitespace on both sides/);
    expect(parseExpr("5 *3").error?.message).toMatch(/whitespace on both sides/);
    expect(parseExpr("(a + b)-1").error?.message).toMatch(/spaces around "-"/);
    expect(parseExpr("a>>b").error?.message).toMatch(/whitespace on both sides/);
  });

  it("gives a helpful hint when subtraction spaces are omitted on a variable", () => {
    expect(() => evaluate("width-1", { width: 10 })).toThrow(EvalError);
    expect(() => evaluate("width-1", { width: 10 })).toThrow(/did you mean "width - 1"/);
  });

  it("evaluates >> pipe chains with implicit first-arg and _ placeholder", () => {
    expect(evaluate("delay-ticks / 8 >> round >> clamp(1, 320)", { "delay-ticks": 64 })).toBe(8);
    expect(evaluate("delay-ticks / 8 >> round >> clamp(1, 320)", { "delay-ticks": 3000 })).toBe(
      320,
    );
    expect(evaluate("delay-ticks / 8 >> round >> clamp(1, 320)", { "delay-ticks": 0 })).toBe(1);
    expect(evaluate("10 >> _ + 1 >> _ * 2")).toBe(22);
    expect(evaluate("delay / 4 >> floor > 2", { delay: 12 })).toBe(true);
    expect(evaluate("delay / 4 >> floor > 2", { delay: 8 })).toBe(false);
  });

  it("picks an item from a list by its index", () => {
    const colors = ["white", "black"];
    expect(evaluate("colors[0]", { colors })).toBe("white");
    expect(evaluate('colors[index + 1] + "_wool"', { colors, index: 0 })).toBe("black_wool");
    expect(evaluate("[[1, 2], [3, 4]][1][0]")).toBe(3);
    expect(evaluate("1 >> colors[_]", { colors })).toBe("black");
    expect(evaluate("inner.colors[1]", { colors })).toBe("black");
  });

  it("joins text with text or a number", () => {
    expect(evaluate('"water:" + (level + 1)', { level: 2 })).toBe("water:3");
    expect(evaluate('2 + "x"')).toBe("2x");
    expect(() => evaluate('"water:" + true')).toThrow(/expected a number/);
  });

  it("explains an index that does not work", () => {
    const colors = ["white", "black"];
    expect(() => evaluate("colors[2]", { colors })).toThrow(/no item 2: they go from 0 to 1/);
    expect(() => evaluate("colors[0.5]", { colors })).toThrow(/no item 0.5/);
    expect(() => evaluate('colors["a"]', { colors })).toThrow(/expected a number/);
    expect(() => evaluate("color[0]", { color: "white" })).toThrow(/Only a list has items/);
    expect(parseExpr("colors[0").error?.message).toMatch(/Expected "]"/);
    expect(parseExpr("colors [0]").error).toBeDefined();
  });

  it("supports stack() and pad() inventory helpers via pipes", () => {
    const slots = evaluate('delay-ticks / 8 >> round >> clamp(1, 320) >> stack("cobblestone", _)', {
      "delay-ticks": 1040, // 130 items -> 64, 64, 2
    });
    expect(slots).toEqual([
      { __slot: true, id: "cobblestone", count: 64 },
      { __slot: true, id: "cobblestone", count: 64 },
      { __slot: true, id: "cobblestone", count: 2 },
    ]);

    const padded = evaluate('stack("cobblestone", 70) >> pad(5)', {});
    expect(padded).toEqual([
      { __slot: true, id: "cobblestone", count: 64 },
      { __slot: true, id: "cobblestone", count: 6 },
      "",
      "",
      "",
    ]);
  });

  it("reads items by id and title between backticks", () => {
    const potion = "splash_potion[potion_contents=infested]";
    expect(evaluate(`id\`${potion}\``, {})).toBe(potion);
    expect(evaluate("[] >> add(item`Splash Potion of Infestation`, 2)", {})).toEqual([
      potion,
      potion,
    ]);
    expect(evaluate('item`Jack o\'Lantern` + ":41"', {})).toBe("jack_o_lantern:41");
    // `item` and `id` can still be the names of params.
    expect(evaluate('item + ":41"', { item: "stick" })).toBe("stick:41");
    const { error } = parseExpr("[id`stick`, id`stik`]");
    expect(error?.message).toContain('"stik" is not a Minecraft item id.');
    expect(error?.span).toMatchObject({ start: 12, end: 20 });
  });

  it("adds an item to a list with add(), in one slot each", () => {
    expect(evaluate('[] >> add("splash_potion", 3)', {})).toEqual(Array(3).fill("splash_potion"));
    expect(evaluate('[""] >> add(null, 2) >> add("stick")', {})).toEqual(["", null, null, "stick"]);
    expect(evaluate('["a"] >> add(["b", "c"], 2)', {})).toEqual(["a", "b", "c", "b", "c"]);
    expect(evaluate('["a"] >> add("b", 0)', {})).toEqual(["a"]);
    expect(() => evaluate('"a" >> add("b", 2)', {})).toThrow(/adds to a list/);
    expect(() => evaluate('[] >> add("a", 5000)', {})).toThrow(/up to 1000 slots/);
  });

  it("parses angle literals (cw/ccw) and objects with signed axis keys", () => {
    expect(evaluate("90cw")).toBe(90);
    expect(evaluate("90ccw")).toBe(270);
    expect(evaluate("270ccw")).toBe(90);
    expect(evaluate("180ccw")).toBe(180);
    expect(evaluate("{ x: 3, -z: width }", { width: 5 })).toEqual({ x: 3, "-z": 5 });
  });

  it("supports boolean logic and short-circuiting", () => {
    expect(evaluate("a > 0 && 10 / a == 5", { a: 2 })).toBe(true);
    expect(evaluate("a > 0 && 10 / a == 5", { a: 0 })).toBe(false);
    expect(evaluate("a == 0 || 10 / a == 5", { a: 0 })).toBe(true);
    expect(evaluate("!flag", { flag: false })).toBe(true);
  });

  it("supports odd/even builtins, ternary with surrounding spaces, and scope qualifiers", () => {
    expect(evaluate("0 >> even ? 1 : 2")).toBe(1);
    expect(evaluate("1 >> even ? 1 : 2")).toBe(2);
    expect(evaluate("1 >> odd ? 10 : 20")).toBe(10);
    expect(parseExpr("a? 1 : 2").error?.message).toMatch(/whitespace on both sides/);
    expect(parseExpr("a ? 1: 2").error?.message).toMatch(/whitespace on both sides/);

    const isBlock = (id: string) => id === "slime_block" || id === "honey_block" || id === "glass";
    const parsed = parseExpr("repeat-index >> even ? slime_block : honey_block");
    expect(parsed.error).toBeUndefined();
    expect(evalExpr(parsed.node!, { vars: { "repeat-index": 0 }, isBlock })).toBe("slime_block");
    expect(evalExpr(parsed.node!, { vars: { "repeat-index": 1 }, isBlock })).toBe("honey_block");

    const scoped = parseExpr("global.glass");
    expect(
      evalExpr(scoped.node!, {
        vars: { glass: "red_stained_glass" },
        innerVars: { glass: "red_stained_glass" },
        outerVars: { glass: "white_stained_glass" },
        isBlock,
      }),
    ).toBe("glass");
    expect(
      evalExpr(parseExpr("outer.glass").node!, {
        vars: { glass: "red_stained_glass" },
        innerVars: { glass: "red_stained_glass" },
        outerVars: { glass: "white_stained_glass" },
        isBlock,
      }),
    ).toBe("white_stained_glass");
  });
});
