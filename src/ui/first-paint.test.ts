import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { parseRoute } from "./route";

const script = readFileSync("public/first-paint.js", "utf8");

const BASE = "/app/";

function run(place: string, saved: Record<string, string> = {}) {
  const location = new URL(place, "https://me.github.io/app/");
  const styles = new Map<string, string>();
  const classes = new Set<string>();
  const body = {
    dataset: {} as Record<string, string>,
    classList: { toggle: (name: string, on: boolean) => on && classes.add(name) },
  };
  const style = { setProperty: (name: string, value: string) => styles.set(name, value) };
  const currentScript = { src: "https://me.github.io/app/first-paint.js" };
  const page = { body, documentElement: { style }, currentScript };
  const storage = { getItem: (key: string) => saved[key] ?? null };
  // eslint-disable-next-line typescript/no-implied-eval -- It is a script of a page, not a module.
  new Function("location", "document", "localStorage", script)(location, page, storage);
  const { route, mode } = body.dataset;
  return { route, mode, styles: Object.fromEntries(styles), classes: [...classes] };
}

describe("first-paint.js", () => {
  it("picks the same page as the app", () => {
    const places = [
      "",
      "index.html",
      "browse",
      "browse/",
      "viewer",
      "compose",
      "help",
      "help/shapes#ready-made",
    ];
    places.push(
      "helper",
      "components/x",
      "community",
      "community?s=",
      "community?s=@etho/builds/x",
      "%",
    );
    places.push(
      "#/",
      "#/browse",
      "#/compose/",
      "#/help/shapes",
      "#/helper",
      "#/components/x",
      "#/@etho/builds/x",
    );
    for (const place of places)
      expect(run(place).route, place).toBe(
        parseRoute(new URL(place, "https://me.github.io/app/"), BASE).view,
      );
  });

  it("starts in the mode that the link asks for, or else in the last one", () => {
    expect(run("builds/x").mode).toBe("source");
    expect(run("builds/x", { mode: "build" }).mode).toBe("build");
    expect(run("builds/x?mode=source", { mode: "build" }).mode).toBe("source");
    expect(run("community?s=@etho/builds/x&mode=build").mode).toBe("build");
    expect(run("compose", { mode: "source" }).mode).toBe("build");
  });

  it("puts back the panels as they were left, by the names that the app saves them under", () => {
    const saved = { "panel-width": "512", "details-height": "0", "panel-collapsed": "1" };
    expect(run("viewer", saved)).toMatchObject({
      styles: { "--panel-width": "512px" },
      classes: ["panel-collapsed"],
    });
    const layout = readFileSync("src/ui/layout.ts", "utf8");
    for (const key of [
      "panel-width",
      "panel-height",
      "details-height",
      "blocks-height",
      "cells-height",
    ])
      for (const text of [`variable: "--${key}"`, `key: "${key}"`, `"${key}"`])
        expect(text === `"${key}"` ? script : layout).toContain(text);
    expect(layout).toContain('COLLAPSED_KEY = "panel-collapsed"');
  });
});
