// The schematics in schematics/*.txt, with what the picker needs to know about them.
export const LEVELS = ["easy", "medium", "hard"] as const;
export type Level = (typeof LEVELS)[number];

const CATEGORY_ORDER = [
  "Item handling",
  "Clocks and timers",
  "Pulse and logic",
  "Signal transmission",
  "Shulker boxes",
  "Minecarts",
  "Utility",
  "Demos",
];

export interface Entry {
  key: string;
  name: string;
  category: string;
  complexity: Level | undefined;
  text: string;
}

const files = import.meta.glob<string>("../schematics/*.txt", {
  query: "?raw",
  import: "default",
  eager: true,
});

const header = (text: string, name: string) =>
  text.match(new RegExp(`^\\s*${name}\\s*:\\s*(.+?)\\s*$`, "im"))?.[1];

export const entries: Entry[] = Object.entries(files)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([path, text]) => ({
    key: path,
    // The first comment line of a file is its name.
    name: text.match(/^#\s*(.+)/)?.[1].trim() ?? path.split("/").pop()!,
    category: header(text, "category") ?? "Uncategorised",
    complexity: LEVELS.find((level) => level === header(text, "complexity")?.toLowerCase()),
    text,
  }));

const rank = (category: string) => {
  const index = CATEGORY_ORDER.indexOf(category);
  return index < 0 ? CATEGORY_ORDER.length : index;
};

export const categories = [...new Set(entries.map((entry) => entry.category))].sort(
  (a, b) => rank(a) - rank(b) || a.localeCompare(b),
);
