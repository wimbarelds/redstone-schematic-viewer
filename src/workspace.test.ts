import { beforeEach, expect, test, vi } from "vite-plus/test";
import type { Entry } from "./library/catalog";
import { createWorkspace } from "./workspace";

const library = new Map<string, Entry>();
vi.mock("./library/catalog", () => ({ findEntry: (path: string) => library.get(path) }));
const entry = (path: string, text: string) => {
  const one = { key: path, path, text } as Entry;
  library.set(path, one);
  return one;
};

beforeEach(() => {
  library.clear();
  const kept = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
  });
});

test("opens each schematic once, and goes to the next one when it closes", () => {
  const workspace = createWorkspace();
  const farm = entry("builds/farm", "# Farm\r\n");
  const a = workspace.add(farm.text, "Farm", farm);
  const b = workspace.add("# New\n", "New");
  const c = workspace.add("# New\n", "New");
  expect(a.savedText).toBe("# Farm\n");
  expect(workspace.of(farm)).toBe(a);
  expect(new Set(workspace.tabs.map(({ id }) => id)).size).toBe(3);
  expect(workspace.remove(b)).toBe(c);
  expect(workspace.remove(c)).toBe(a);
  expect(workspace.remove(a)).toBeUndefined();
});

test("has the same tabs after a reload, with what was not saved", () => {
  const before = createWorkspace();
  const farm = entry("builds/farm", "# Farm\n");
  const clock = entry("components/clock", "# Clock\n");
  before.add(farm.text, "Farm", farm);
  const changed = before.add(clock.text, "Clock", clock);
  changed.editor.text = "# Clock 2\n";
  before.store(changed);

  // Both were changed in the library too.
  entry("builds/farm", "# Farm 3\n");
  entry("components/clock", "# Clock 3\n");
  const after = createWorkspace();
  const active = after.restore()!;
  expect(active.id).toBe(changed.id);
  expect([active.editor.text, active.savedText]).toEqual(["# Clock 2\n", "# Clock 3\n"]);
  expect(after.tabs[0].editor.text).toBe("# Farm 3\n");
});

test("knows a schematic of somebody else again when it has been loaded", () => {
  const before = createWorkspace();
  const shared = entry("@somebody/farm", "# Farm\n");
  before.store(before.add(shared.text, "Farm", shared));
  library.clear();
  const after = createWorkspace();
  const tab = after.restore()!;
  expect(tab.entry).toBeUndefined();
  expect(after.of(shared)).toBe(tab);
  expect(tab.entry).toBe(shared);
});

test("starts empty when what was kept cannot be read", () => {
  sessionStorage.setItem("open-schematics", "{");
  expect(createWorkspace().restore()).toBeUndefined();
});
