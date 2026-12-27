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
