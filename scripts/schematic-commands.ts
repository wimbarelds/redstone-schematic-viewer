// Checks schematics without the app, and tells whether they still give the same blocks: see the README.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { entries, resolveLibraryDocument, type Entry } from "../src/library/catalog";
import { composeDocument, type ComposedScene, type ResolvedParam } from "../src/language/compose";
import type { Value } from "../src/language/expr";
import { parseDocument } from "../src/language/parser";
import { listBlocks, simplify, valuesToTry } from "../src/language/simplify";
import { isItem } from "../src/minecraft/items";
import { blockstateProperties, isBlock } from "../src/minecraft/resources";
import { compareBlocks, packBlocks, type Difference, type PackedBlocks } from "./compare-blocks";

/** Where `hash --save` keeps the hashes, for each schematic by the values of its params. */
const SAVED = "_local/schematic-hashes.json";
type Hashes = Record<string, Record<string, string>>;
/** Next to it are the blocks that each hash stands for, to tell what is different. */
const SAVED_BLOCKS = "_local/schematic-blocks.json.gz";
type Blocks = Record<string, PackedBlocks>;

const DEFAULTS = "defaults";

const show = (value: Value) => (typeof value === "string" ? value : JSON.stringify(value));

function compose(entry: Entry, paramOverrides: Record<string, Value> = {}): ComposedScene {
  return composeDocument(parseDocument(entry.text, { isBlock }), {
    paramOverrides,
    resolveSchematic: (path) => resolveLibraryDocument(path, isBlock),
    isBlock,
    isItem,
    statesOf: blockstateProperties,
  });
}

/** The schematic with its defaults, then with each param at its limits and options. */
function variantsOf(entry: Entry): Array<[label: string, scene: ComposedScene]> {
  const scene = compose(entry);
  return [
    [DEFAULTS, scene],
    ...valuesToTry(scene.params).map((values): [string, ComposedScene] => [
      Object.entries(values)
        .map(([name, value]) => `${name} = ${show(value)}`)
        .join(),
      compose(entry, values),
    ]),
  ];
}

/** The schematics that go by this name, which can be a path, a folder or a part of either. */
function find(name: string): Entry[] {
  const path = name
    .replaceAll("\\", "/")
    .replace(/^(\.\/)?schematics\//, "")
    .replace(/\.txt$/, "")
    .toLowerCase();
  const exact = entries.filter((entry) => entry.path === path || entry.path.endsWith(`/${path}`));
  return exact.length ? exact : entries.filter((entry) => entry.path.includes(path));
}

function validate(found: Entry[]): number {
  let [errors, warnings] = [0, 0];
  for (const entry of found) {
    const seen = new Set<string>();
    for (const [label, scene] of variantsOf(entry)) {
      for (const [kind, list] of [
        ["error", scene.errors],
        ["warning", scene.warnings],
      ] as const) {
        for (const { message, span } of list) {
          if (seen.has(message)) continue;
          if (!seen.size) console.log(`schematics/${entry.path}.txt`);
          seen.add(message);
          if (kind === "error") errors++;
          else warnings++;
          const line = !span || /^Line \d/.test(message) ? "" : `Line ${span.line}: `;
          console.log(`  ${kind}: ${line}${message}${label === DEFAULTS ? "" : ` (${label})`}`);
        }
      }
    }
  }
  console.log(`${found.length} checked: ${errors} errors, ${warnings} warnings.`);
  return errors ? 1 : 0;
}

const digest = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);

/** How many kinds of differences to list for each schematic, unless only that one was asked for. */
const MAX_LISTED = 10;

function writeDifference({ text, places }: Difference): string {
  const some = places.slice(0, 3).map((place) => `[${place.replaceAll(",", ", ")}]`);
  const more = places.length > some.length ? ", ..." : "";
  return `${`${places.length}x`.padStart(8)}  ${text}  at ${some.join(", ")}${more}`;
}

/** Lists what is different, once for all values of the params that it is the same for. */
function showDifferences(
  labels: string[],
  before: (label: string) => PackedBlocks | undefined,
  after: (label: string) => PackedBlocks | undefined,
  max: number,
) {
  const shown = new Map<string, { labels: string[]; lines: string[] }>();
  for (const label of labels) {
    const [old, now] = [before(label), after(label)];
    const differences = old && now ? compareBlocks(old, now) : [];
    const lines = differences.slice(0, max).map(writeDifference);
    if (!now) lines.push("          no longer tried");
    else if (!old) lines.push("          no blocks were saved for this");
    if (differences.length > max)
      lines.push(`          and ${differences.length - max} other kinds of differences`);
    const key = old && now ? differences.map(({ text }) => text).join("\n") : lines.join();
    const same = shown.get(key);
    if (same) same.labels.push(label);
    else shown.set(key, { labels: [label], lines });
  }
  for (const { labels, lines } of shown.values())
    console.log([`    ${labels.join("; ")}:`, ...lines].join("\n"));
}

function hash(found: Entry[], save: boolean, isAll: boolean): number {
  const saved: Hashes = existsSync(SAVED) ? JSON.parse(readFileSync(SAVED, "utf8")) : {};
  const compares = !save && Object.keys(saved).length > 0;
  const savedBlocks: Blocks = existsSync(SAVED_BLOCKS)
    ? JSON.parse(gunzipSync(readFileSync(SAVED_BLOCKS)).toString())
    : {};
  const now: Hashes = {};
  const blocks: Blocks = {};
  let [failed, changed] = [0, 0];
  for (const entry of found) {
    const variants = variantsOf(entry);
    const wrong = variants.find(([, scene]) => scene.errors.length);
    if (wrong) {
      failed++;
      console.log(`${"has errors".padEnd(16)}  ${entry.path}`);
      continue;
    }
    const hashes = Object.fromEntries(
      variants.map(([label, scene]) => [label, digest(simplify(scene))]),
    );
    now[entry.path] = hashes;
    if (save)
      for (const [label, scene] of variants)
        blocks[hashes[label]!] ??= packBlocks(listBlocks(scene));
    const before = saved[entry.path];
    let result = "";
    let different: string[] = [];
    if (compares && !before) result = "  new";
    else if (compares) {
      const labels = new Set([...Object.keys(before!), ...Object.keys(hashes)]);
      different = [...labels].filter((label) => before![label] !== hashes[label]);
      if (different.length) {
        changed++;
        result = `  CHANGED (${different.join("; ")})`;
      }
    }
    const values = Object.values(hashes);
    console.log(`${values.length > 1 ? digest(values.join()) : values[0]}  ${entry.path}${result}`);
    if (different.length) {
      const scenes = new Map(variants);
      showDifferences(
        different,
        (label) => savedBlocks[before![label] ?? ""],
        (label) => (scenes.has(label) ? packBlocks(listBlocks(scenes.get(label)!)) : undefined),
        found.length === 1 ? Infinity : MAX_LISTED,
      );
    }
  }
  if (save) {
    // What has errors now keeps the hash that it had.
    mkdirSync(dirname(SAVED), { recursive: true });
    const all = { ...saved, ...now };
    const used = new Set(Object.values(all).flatMap((hashes) => Object.values(hashes)));
    const kept = Object.entries({ ...savedBlocks, ...blocks }).filter(([key]) => used.has(key));
    writeFileSync(SAVED_BLOCKS, gzipSync(JSON.stringify(Object.fromEntries(kept))));
    writeFileSync(SAVED, `${JSON.stringify(all, null, 2)}\n`);
    console.log(`Saved ${Object.keys(now).length} to ${SAVED}.`);
  }
  const paths = new Set(entries.map(({ path }) => path));
  const gone = compares && isAll ? Object.keys(saved).filter((path) => !paths.has(path)) : [];
  for (const path of gone) console.log(`${"gone".padEnd(16)}  ${path}`);
  if (compares)
    console.log(
      `${found.length} compared: ${changed} changed, ${failed} with errors, ${gone.length} gone.`,
    );
  else if (failed) console.log(`${failed} with errors: see "vp run validate".`);
  return failed || changed || gone.length ? 1 : 0;
}

/** The values of the params, as comments: they are all worked out in the text itself. */
const describeParam = ({ name, value, defaultValue, min, max, options }: ResolvedParam) => {
  const limits = [
    ...(value === defaultValue ? [] : [`default ${show(defaultValue)}`]),
    ...(min === undefined ? [] : [`min ${min}`]),
    ...(max === undefined ? [] : [`max ${max}`]),
    ...(options ? [`options ${options.map(show).join(", ")}`] : []),
  ];
  return `# ${name} = ${show(value)}${limits.length ? ` (${limits.join(", ")})` : ""}`;
};

function writeSimple(found: Entry[], values: Record<string, Value>): number {
  const texts = found.map((entry) => {
    const scene = compose(entry, values);
    const unknown = Object.keys(values).find(
      (name) => !scene.params.some((param) => param.name === name),
    );
    if (unknown) {
      console.error(`${entry.path} has no param "${unknown}".`);
      return "";
    }
    if (scene.errors.length) {
      console.error(`${entry.path} has errors: see "vp run validate ${entry.path}".`);
      return "";
    }
    return [`# ${entry.path}`, ...scene.params.map(describeParam), "", simplify(scene)].join("\n");
  });
  console.log(texts.filter(Boolean).join("\n"));
  return texts.every(Boolean) ? 0 : 1;
}

function readValue(text: string): Value {
  if (text === "true" || text === "false") return text === "true";
  return text.trim() && !Number.isNaN(Number(text)) ? Number(text) : text;
}

export function run(command: string, args: string[]): number {
  const flags = args.filter((arg) => arg.startsWith("--"));
  const names = args.filter((arg) => !arg.startsWith("--") && !arg.includes("="));
  const values = args.filter((arg) => !arg.startsWith("--") && arg.includes("="));
  const unknown = [
    ...flags.filter((flag) => command !== "hash" || flag !== "--save"),
    ...(command === "simplify" ? [] : values),
    ...names.slice(1),
  ];
  if (unknown.length) {
    console.error(`"${unknown[0]}" is not understood here. Give at most one schematic.`);
    return 1;
  }
  const found = names[0] ? find(names[0]) : entries;
  if (!found.length) {
    console.error(`There is no schematic "${names[0]}".`);
    return 1;
  }
  if (command === "validate") return validate(found);
  if (command === "hash") return hash(found, flags.includes("--save"), !names.length);
  return writeSimple(
    found,
    Object.fromEntries(
      values.map((arg) => {
        const at = arg.indexOf("=");
        return [arg.slice(0, at), readValue(arg.slice(at + 1))];
      }),
    ),
  );
}
