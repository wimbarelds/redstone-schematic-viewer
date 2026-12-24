import { describe, expect, it } from "vite-plus/test";
import { entries, linkPath } from "./catalog";
import { parseRoute, schematicHash } from "./route";

describe("routes", () => {
  it("links to every shipped schematic", () => {
    for (const entry of entries) {
      expect(parseRoute(schematicHash(linkPath(entry)))).toEqual({
        view: "viewer",
        path: entry.path,
      });
    }
  });

  it("tells the views apart from schematic paths", () => {
    expect(parseRoute("")).toEqual({ view: "viewer" });
    expect(parseRoute("#/")).toEqual({ view: "viewer" });
    expect(parseRoute("#/compose")).toEqual({ view: "compose" });
    expect(parseRoute("#/browse")).toEqual({ view: "browse" });
    expect(parseRoute("#/components/torch-clock/")).toEqual({
      view: "viewer",
      path: "components/torch-clock",
    });
  });

  it("gives a browser-saved schematic no link", () => {
    expect(schematicHash(linkPath({ ...entries[0], path: "builds/mine", origin: "browser" }))).toBe(
      "#/",
    );
  });
});
