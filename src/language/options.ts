// The options that each thing takes in its `{ }`.
import type { Diagnostic, OptionsBagNode } from "./ast";

const PLACED = ["at", "overlap", "overlap-mode", "interactive"];
const CONTAINER = ["stack", "overlap", "overlap-mode"];

export const OPTIONS = {
  slice: ["plane", ...PLACED],
  shape: ["plane", ...PLACED],
  subcomponent: CONTAINER,
  build: CONTAINER,
  insert: [
    "at",
    "offset",
    "params",
    "rotate",
    "flip",
    "repeat",
    "repeat-step",
    "repeat-gap",
    "repeat-overlap",
    "overlap",
    "overlap-mode",
    "interactive",
  ],
  param: ["min", "max", "step", "options"],
  draw: ["params", "block", "fill", "border", "diagonals", "at"],
  punch: ["params", "border", "diagonals", "at"],
};
export type HasOptions = keyof typeof OPTIONS;

/** What is wrong with an option by this name, or undefined if there is one. */
function problemWith(of: HasOptions, key: string): string | undefined {
  const known = OPTIONS[of];
  if (known.includes(key)) return undefined;
  if (of === "punch" && (key === "block" || key === "fill"))
    return "a punch only takes a border, which goes around the hole.";
  return `${of} has no option "${key}" (it has ${known.join(", ")}).`;
}

type Entry = OptionsBagNode["entries"][number];

/** The keys that `what` does not have. */
export const unknownKeys = (what: string, entries: Entry[], known: string[]): Diagnostic[] =>
  entries
    .filter(({ key }) => !known.includes(key))
    .map(({ key, keySpan }) => ({
      message: `Line ${keySpan.line}: ${what} has no "${key}" (it has ${known.join(", ")}).`,
      span: keySpan,
    }));

/** The mistakes in the names of options. */
export function unknownOptions(of: HasOptions, bag: OptionsBagNode | undefined): Diagnostic[] {
  return (bag?.entries ?? []).flatMap(({ key, keySpan }) => {
    const problem = problemWith(of, key);
    return problem ? [{ message: `Line ${keySpan.line}: ${problem}`, span: keySpan }] : [];
  });
}
