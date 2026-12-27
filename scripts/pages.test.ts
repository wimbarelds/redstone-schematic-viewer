import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { entries } from "../src/library/catalog";
import { HELP_TOPICS } from "../src/panels/help-content";
import { addressOf, schematicAddress } from "../src/ui/route";
import { listPages, pageHtml } from "./pages";

describe("the pages of the built site", () => {
  const pages = listPages();
  const files = new Set(pages.map(({ path }) => `/${path}`));

  it("has a file for every address that the app makes", () => {
    const addresses = [
      ...entries.map(({ path }) => schematicAddress(path)),
      ...(["browse", "viewer", "compose", "help"] as const).map((view) => addressOf({ view })),
      ...HELP_TOPICS.map(({ id }) => addressOf({ view: "help", topic: id })),
      schematicAddress("@etho/builds/clock").split("?")[0],
    ];
    expect(addresses.filter((address) => !files.has(address))).toEqual([]);
    expect(files.size).toBe(pages.length);
  });

  it("gives each a title and a description of its own", () => {
    const html = readFileSync("index.html", "utf8");
    const farm = pageHtml(
      html,
      pages.find(({ path }) => path === "builds/mob-farm")!,
    );
    expect(farm).toContain("<title>General mob farm · Redstone TextSchematics</title>");
    expect(farm).toMatch(/<meta name="description" content="Collects the drops of hostile mobs/);
    expect(farm).toContain('rel="preload"');
    const help = pageHtml(
      html,
      pages.find(({ path }) => path === "help/shapes")!,
    );
    expect(help).not.toContain('rel="preload"');
    const odd = pageHtml(html, { path: "x", title: '"$&<b>', description: '">' });
    expect(odd).toContain("<title>&#34;$&#38;&#60;b&#62; · Redstone TextSchematics</title>");
    for (const { description, path } of pages) {
      expect(description.length, path).toBeGreaterThan(20);
      expect(description.length, path).toBeLessThan(205);
    }
    const titles = pages.flatMap(({ title }) => title ?? []);
    expect(new Set(titles).size).toBe(titles.length);
  });
});
