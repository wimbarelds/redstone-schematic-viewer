import { describe, expect, it } from "vite-plus/test";
import { changesBetween } from "./changes";

const SAVED = `legend:
  S = stone
  G = glass

slice "wall":
  | S | G | S |
  | S | . | S |
  | S | S | S |

build:
  insert "wall"
`;
/** The changes as a text, with what is marked in a line between brackets. */
function shown(before: string, after: string) {
  const { hunks, respaced } = changesBetween(before, after);
  const lines = hunks.map(({ line, lines: all }) => [
    `at ${line}`,
    ...all.map(({ kind, start, end, marks }) => {
      const text = kind === "removed" ? before : after;
      let out = "";
      let at = start;
      for (const mark of marks) {
        out += `${text.slice(at, mark.start)}[${text.slice(mark.start, mark.end)}]`;
        at = mark.end;
      }
      return { same: "  ", removed: "- ", added: "+ " }[kind] + out + text.slice(at, end);
    }),
  ]);
  return { lines, respaced };
}

describe("changesBetween", () => {
  it("has nothing for the same text", () => {
    expect(shown(SAVED, SAVED)).toEqual({ lines: [], respaced: false });
  });

  it("marks the cell that changed, with the lines around it", () => {
    const after = SAVED.replace("| S | . | S |", "| S | G | S |");
    expect(shown(SAVED, after).lines).toEqual([
      [
        "at 7",
        '  slice "wall":',
        "    | S | G | S |",
        "-   | S | [.] | S |",
        "+   | S | [G] | S |",
        "    | S | S | S |",
        "  ",
      ],
    ]);
  });

  it("marks what a row got more of", () => {
    const after = SAVED.replace("| S | . | S |", "| S | . | S | . | G |");
    expect(shown(SAVED, after).lines[0]).toContain("+   | S | . | S [| . | G ]|");
  });

  it("marks a new column, on the side that it is on", () => {
    const rows = (...lines: string[]) =>
      `slice "a":\n${lines.map((line) => `  ${line}\n`).join("")}`;
    const old = rows("| . | S |", "| G | . |", "", "| . | . |");
    const added = (after: string) =>
      shown(old, after)
        .lines.flat()
        .filter((line) => line.startsWith("+"));
    expect(added(rows("| . | S | . |", "| G | . | . |", "", "| . | . | . |"))).toEqual([
      "+   | . | S [| . ]|",
      "+   | G | . [| . ]|",
      "+   | . | . [| . ]|",
    ]);
    expect(added(rows("| . | . | S |", "| . | G | . |", "", "| . | . | . |"))).toEqual([
      "+   [| . ]| . | S |",
      "+   [| . ]| G | . |",
      "+   [| . ]| . | . |",
    ]);
  });

  it("marks a new row and a new column, and the block that these are for", () => {
    const after = SAVED.replace(
      /  \| S \| G[^]*?\n\n/,
      "  | . | . | . | G |\n  | S | G | S | . |\n  | S | . | S | . |\n  | S | G | S | . |\n\n",
    );
    expect(shown(SAVED, after).lines[0]!.filter((line) => line.startsWith("+"))).toEqual([
      "+   [| . | . | . | G ]|",
      "+   | S | G | S [| . ]|",
      "+   | S | . | S [| . ]|",
      "+   | S | [G] | S [| . ]|",
    ]);
  });

  it("leaves out lines that were only lined up again", () => {
    const after = SAVED.replace(
      "  S = stone\n  G = glass",
      "  S  = stone\n  G  = glass\n  Rp = repeater",
    )
      .replace("| S | G | S |", "| S  | G | S |")
      .replace("| S | . | S |", "| Rp | . | S |")
      .replace("| S | S | S |", "| S  | S | S |");
    expect(shown(SAVED, after)).toEqual({
      lines: [
        [
          "at 4",
          "    S  = stone",
          "    G  = glass",
          "+   Rp = repeater",
          "  ",
          '  slice "wall":',
          "    | S  | G | S |",
          "-   | [S] | . | S |",
          "+   | [Rp] | . | S |",
          "    | S  | S | S |",
          "  ",
        ],
      ],
      respaced: true,
    });
  });

  it("shows changes that are far from each other apart", () => {
    const after = SAVED.replace("S = stone", "S = smooth_stone").replace(
      'insert "wall"',
      'insert "wall" { rotate: 90cw }',
    );
    const { lines } = shown(SAVED, after);
    expect(lines.map(([at]) => at)).toEqual(["at 2", "at 11"]);
  });

  it("shows all of a text that was not there before", () => {
    const { hunks } = changesBetween("", "a\nb");
    expect(hunks[0].lines.filter(({ kind }) => kind === "added")).toHaveLength(2);
  });
});
