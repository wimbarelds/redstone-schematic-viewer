// Symbols for blocks that are not in the legend yet: what others use for them, and how well one fits.
import type { DocumentNode, LegendEntryNode } from "../language/ast";
import type { PartNode } from "./parts-model";

export interface LegendRow {
  symbol: string;
  /** Unknown if it depends on something that has no value. */
  block?: string;
  /** What is written, if it depends on something, such as a parameter. */
  formula?: string;
}

/** The symbols that can be used in a part: those of the schematic, and of the subcomponents around it. */
export function legendOf(
  text: string,
  doc: DocumentNode,
  node: PartNode | undefined,
  known: ReadonlyMap<string, string>,
): LegendRow[] {
  const entries = new Map<string, LegendEntryNode>();
  const add = (list: LegendEntryNode[] = []) => {
    for (const entry of list) entries.set(entry.symbol, entry);
  };
  add(doc.legend);
  const around: PartNode[] = [];
  for (let part = node; part; part = part.parent) around.unshift(part);
  for (const { defines } of around) if (defines?.kind === "subcomponent") add(defines.legend);
  return [...entries.values()].map(({ symbol, blockId, blockIdSpan: { start, end } }) =>
    blockId
      ? { symbol, block: blockId }
      : { symbol, block: known.get(symbol), formula: text.slice(start, end) },
  );
}

/** Which symbols schematics use for which blocks, and in how many. */
export interface SymbolUse {
  ofBlock: Map<string, Map<string, number>>;
  bySymbol: Map<string, Map<string, number>>;
  /** How many schematics have the block in their legend. */
  schematics: Map<string, number>;
}

export function readSymbolUse(
  texts: Iterable<string>,
  isBlock: (id: string) => boolean,
): SymbolUse {
  const use: SymbolUse = { ofBlock: new Map(), bySymbol: new Map(), schematics: new Map() };
  const count = (map: Map<string, Map<string, number>>, a: string, b: string) => {
    const counts = map.get(a) ?? new Map<string, number>();
    map.set(a, counts.set(b, (counts.get(b) ?? 0) + 1));
  };
  for (const text of texts) {
    const seen = new Set<string>();
    const start = text.search(/^legend\s*:/m);
    if (start < 0) continue;
    for (const line of text.slice(start).split("\n").slice(1)) {
      if (/^\S/.test(line)) break;
      const [, symbol, block] = line.match(/^\s+([A-Za-z]\w*)\s*=\s*([a-z_]+)\s*(?:#|$)/) ?? [];
      if (!symbol || !block || !isBlock(block)) continue;
      count(use.ofBlock, block, symbol);
      count(use.bySymbol, symbol, block);
      if (!seen.has(block)) use.schematics.set(block, (use.schematics.get(block) ?? 0) + 1);
      seen.add(block);
    }
  }
  return use;
}

export interface Fit {
  symbol: string;
  /** From 0 to 100. */
  score: number;
  /** It can't be used at all. */
  taken?: boolean;
  why: string[];
}

export const POOR = 42;
export const wordFor = ({ score }: Fit) => (score >= 65 ? "Good" : score >= POOR ? "Fair" : "Poor");

export interface SymbolScope {
  legend: LegendRow[];
  /** Names of parameters, imports and so on, which a symbol can't be. */
  names: ReadonlySet<string>;
  use: SymbolUse;
  isBlock: (id: string) => boolean;
  titleOf: (id: string) => string;
}

export const namesIn = ({ params, derived, imports }: DocumentNode): Set<string> =>
  new Set([...params, ...derived].map(({ name }) => name).concat(imports.map((i) => i.alias)));

const unusable = (symbol: string, why: string): Fit => ({
  symbol,
  score: 0,
  taken: true,
  why: [why],
});

/** How well a symbol fits a block, and why. */
export function fitOf(symbol: string, block: string, scope: SymbolScope): Fit {
  const { legend, names, use, isBlock } = scope;
  const title = ({ block: id, formula = "" }: LegendRow) => (id ? scope.titleOf(id) : formula);
  if (!/^[A-Za-z]\w*$/.test(symbol))
    return unusable(symbol, "It starts with a letter, and has only letters and digits after that");
  const same = legend.find((row) => row.symbol === symbol);
  if (same) return unusable(symbol, `Already stands for ${title(same)}`);
  if (names.has(symbol) || isBlock(symbol))
    return unusable(symbol, "Already the name of something else");

  const why: string[] = [];
  const words = block.split("_");
  const small = symbol.toLowerCase();
  const initials = words.map((word) => word[0]).join("");
  let score = [0, 34, 28, 14][symbol.length] ?? 4;

  const mine = use.ofBlock.get(block)?.get(symbol) ?? 0;
  if (mine) {
    const all = use.schematics.get(block) ?? mine;
    score += 20 + 22 * (mine / all);
    why.push(`In ${mine} of ${all} schematics with this block`);
  }
  if (words.some((word) => word[0] === small[0])) {
    score += 22;
    if (!mine)
      why.push(initials === small ? "The first letters of its name" : "Starts like its name");
  } else {
    score -= 22;
    why.push("Does not look like its name");
  }
  if (initials === small || words.join("").startsWith(small)) score += 8;

  const [usual] = [...(use.bySymbol.get(symbol) ?? [])].sort((a, b) => b[1] - a[1]);
  if (usual && usual[0] !== block && usual[1] > mine) {
    score -= 12 + Math.min(20, usual[1]);
    why.push(`Mostly means ${scope.titleOf(usual[0])} elsewhere`);
  }
  const alike = legend.find((row) => row.symbol.toLowerCase() === small);
  if (alike) {
    score -= 24;
    why.push(`Easy to mix up with ${alike.symbol}, which is ${title(alike)}`);
  }
  return { symbol, score: Math.max(3, Math.min(98, Math.round(score))), why };
}

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** The symbols that fit a block best, with the best one first. */
export function suggestSymbols(block: string, scope: SymbolScope): Fit[] {
  const words = block.split("_").filter((word) => word && !["of", "the", "block"].includes(word));
  const first = words[0] ?? block;
  const last = words.at(-1) ?? block;
  const consonant = (word: string) => word.slice(1).replace(/[aeiou]/g, "")[0] ?? word[1] ?? "";
  const used = [...(scope.use.ofBlock.get(block) ?? [])].sort((a, b) => b[1] - a[1]);
  const tries = new Set([
    ...used.slice(0, 4).map(([symbol]) => symbol),
    capital(last[0]!),
    capital(first[0]!),
    capital(
      words
        .map((word) => word[0])
        .join("")
        .slice(0, 3),
    ),
    capital(first[0]! + consonant(first)),
    capital(last[0]! + consonant(last)),
    capital(last.slice(0, 2)),
    capital(first[0]! + last[0]!),
    capital(last.slice(0, 3)),
    capital(`${last[0]}2`),
  ]);
  tries.delete("");
  return [...tries]
    .map((symbol) => fitOf(symbol, block, scope))
    .filter(({ taken }) => !taken)
    .sort((a, b) => b.score - a.score || a.symbol.length - b.symbol.length)
    .slice(0, 5);
}
