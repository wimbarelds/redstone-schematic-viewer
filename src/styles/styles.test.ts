import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";

const read = (path: string) => readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const paths = globSync("src/**/*.css").map((path) => path.replaceAll("\\", "/"));
const index = read("src/styles/index.css");
const parts = paths.filter((path) => !path.endsWith("/index.css"));

/** The selectors that start a rule outside of any other, or inside a media or container query. */
function selectors(css: string): string[] {
  const found: string[] = [];
  const open: boolean[] = [];
  let text = "";
  for (const char of css) {
    if (char === "{") {
      const isQuery = text.trim().startsWith("@");
      if (!isQuery && open.every(Boolean)) found.push(text.trim());
      open.push(isQuery);
      text = "";
    } else if (char === "}") {
      open.pop();
      text = "";
    } else text = char === ";" ? "" : text + char;
  }
  return found;
}

describe("the styles", () => {
  it("are all in index.css, in a layer", () => {
    const imported = [...index.matchAll(/@import "([^"]+)" layer\(\w+\);/g)].map(([, path]) =>
      new URL(path!, "file:///src/styles/").pathname.slice(1),
    );
    expect(imported.toSorted()).toEqual(parts.toSorted());
  });

  it("have one file for each class and id, besides where the pages place them", () => {
    const owners = new Map<string, Set<string>>();
    for (const path of parts) {
      if (path === "src/ui/layout.css") continue;
      for (const selector of selectors(read(path)))
        for (const branch of selector.replace(/^#stage\.flying.*/, "").split(",")) {
          const name = branch.trim().match(/^[.#][\w-]+/)?.[0];
          if (name) owners.set(name, (owners.get(name) ?? new Set()).add(path));
        }
    }
    const shared = [...owners].filter(([, files]) => files.size > 1);
    expect(shared.map(([name, files]) => [name, ...files])).toEqual([]);
  });

  it("only use tokens that exist", () => {
    const all = parts.map(read).join("\n") + readFileSync("public/first-paint.js", "utf8");
    const code = ["src/ui/layout.ts", "src/panels/inventory.ts"].map((p) =>
      readFileSync(p, "utf8"),
    );
    const defined = new Set(
      [...(all + code.join("\n")).matchAll(/(--[\w-]+)["]?\s*[:,]/g)].map((m) => m[1]),
    );
    const used = [...all.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]);
    expect(used.filter((name) => !defined.has(name))).toEqual([]);
  });

  it("take the colours of the app from tokens.css", () => {
    // Those of the game and plain shades of black and white are fine where they are used.
    const own = parts.filter((path) => !/tokens|inventory|block-hud|stage|loader/.test(path));
    const colours = own.flatMap((path) =>
      [...read(path).matchAll(/:[^;{}]*?(#[0-9a-f]{3,8})\b/gi)]
        .map((m) => m[1]!)
        .filter((colour) => !/^#(0{3,6}|f{3,6})[0-9a-f]{0,2}$/i.test(colour))
        .map((colour) => `${path}: ${colour}`),
    );
    expect(colours).toEqual([]);
  });
});
