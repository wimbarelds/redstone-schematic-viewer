import { describe, expect, it } from "vite-plus/test";
import { entries, linkPath } from "../library/catalog";
import { addressOf, parseRoute, schematicAddress } from "./route";

const BASE = "/app/";
const read = (place: string) => parseRoute(new URL(place, "https://me.github.io/app/"), BASE);

describe("routes", () => {
  it("links to every shipped schematic", () => {
    for (const entry of entries) {
      const address = schematicAddress(linkPath(entry));
      expect(address).toBe(`/${entry.path}`);
      expect(parseRoute(new URL(address, "https://me.github.io"), "/")).toEqual({
        view: "viewer",
        path: entry.path,
      });
    }
  });

  it("tells the pages apart from schematic paths", () => {
    expect(read("")).toEqual({ view: "browse" });
    expect(read("viewer")).toEqual({ view: "viewer" });
    // The Composer was a page of its own.
    expect(read("compose")).toEqual({ view: "viewer", mode: "build" });
    expect(read("viewer?mode=source")).toEqual({ view: "viewer", mode: "source" });
    expect(read("builds/a?mode=build")).toEqual({
      view: "viewer",
      path: "builds/a",
      mode: "build",
    });
    expect(read("community?s=@etho/builds/x&mode=build")).toEqual({
      view: "viewer",
      path: "@etho/builds/x",
      mode: "build",
    });
    expect(read("viewer?mode=else")).toEqual({ view: "viewer" });
    expect(read("browse?mode=build")).toEqual({ view: "browse" });
    expect(read("browse/")).toEqual({ view: "browse" });
    expect(read("help")).toEqual({ view: "help" });
    expect(read("community")).toEqual({ view: "browse" });
    expect(read("components/torch-clock/")).toEqual({
      view: "viewer",
      path: "components/torch-clock",
    });
  });

  it("gives everything an address that leads back to it", () => {
    for (const [route, address] of [
      [{ view: "browse" }, "/app/browse"],
      [{ view: "viewer" }, "/app/viewer"],
      [{ view: "help", topic: "shapes" }, "/app/help/shapes"],
      [{ view: "help", topic: "shapes/ready-made" }, "/app/help/shapes#ready-made"],
      [{ view: "viewer", path: "builds/a/b" }, "/app/builds/a/b"],
      [{ view: "viewer", path: "@etho/builds/a_1" }, "/app/community?s=@etho/builds/a_1"],
    ] as const) {
      expect(addressOf(route, BASE)).toBe(address);
      expect(read(address)).toEqual(route);
    }
  });

  it("knows the links from when everything came after a #", () => {
    const now = (old: string) => addressOf(read(old), BASE);
    expect(now("#/")).toBe("/app/viewer");
    expect(now("#/browse")).toBe("/app/browse");
    expect(now("#/builds/mob-farm")).toBe("/app/builds/mob-farm");
    expect(now("#/@etho/builds/clock")).toBe("/app/community?s=@etho/builds/clock");
    expect(now("#/help/shapes/ready-made")).toBe("/app/help/shapes#ready-made");
  });

  it("gives a browser-saved schematic no link", () => {
    const mine = { ...entries[0], path: "builds/mine", origin: "browser" } as const;
    expect(schematicAddress(linkPath(mine))).toBe("/viewer");
  });
});
