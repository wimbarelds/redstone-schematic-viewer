import { expect, test } from "vite-plus/test";
import { createNavigation, type Place } from "./navigation";

test("goes back and forward, but not from where it could not leave", async () => {
  let now: Place<string> = { entry: "a", start: 1, end: 1 };
  let mayLeave = true;
  const navigation = createNavigation<string>(
    () => now,
    async (place) => {
      if (mayLeave) now = place;
      return mayLeave;
    },
  );
  expect(navigation.canGo(-1)).toBe(false);
  await navigation.go({ entry: "a", start: 5, end: 6 });
  await navigation.go({ entry: "b", start: 7, end: 8 });
  await navigation.step(-1);
  expect(now).toEqual({ entry: "a", start: 5, end: 6 });
  mayLeave = false;
  await navigation.step(-1);
  await navigation.go({ entry: "c", start: 0, end: 0 });
  expect(now.start).toBe(5);
  mayLeave = true;
  await navigation.step(1);
  expect(now.entry).toBe("b");
  await navigation.step(-1);
  await navigation.step(-1);
  expect(now.start).toBe(1);
  expect(navigation.canGo(-1)).toBe(false);
  navigation.forget(({ entry }) => entry === "b");
  await navigation.step(1);
  expect(navigation.canGo(1)).toBe(false);
});

test("remembers the tab of a place, and can forget those of a tab", async () => {
  let now: Place<string> = { tab: "1", entry: "a", start: 0, end: 0 };
  const navigation = createNavigation<string>(
    () => now,
    async (place) => {
      now = place;
      return true;
    },
  );
  await navigation.go({ tab: "2", start: 3, end: 3 });
  await navigation.go({ tab: "3", entry: "c", start: 4, end: 4 });
  await navigation.step(-1);
  expect(now).toEqual({ tab: "2", start: 3, end: 3 });
  await navigation.step(1);
  navigation.forget(({ tab, entry }) => tab === "2" && !entry);
  await navigation.step(-1);
  expect(now.tab).toBe("1");
});
