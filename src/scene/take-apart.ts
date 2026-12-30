// Where the parts of a structure go when it is taken apart, so that there is room between all of them, also between those
// that are around or inside each other. Each part comes off another in the direction in which it is free to go, and no
// further than it takes.
import type { Vec } from "../minecraft/blocks";

/** How bad it is when parts do not face each other along an axis, where going through each other is 1. */
const BESIDE = 0.5;
/** The most room to make between two parts, in blocks. */
const MOST_ROOM = 6;
/** How often each part is put back in line with the others. */
const ROUNDS = 40;

type Axis = 0 | 1 | 2;
const AXES: Axis[] = [0, 1, 2];

interface Part {
  low: Vec;
  high: Vec;
  size: Vec;
  /** For each axis, the first and last block of the part on every line along it. */
  lines: Array<Map<string, [first: number, last: number]>>;
}

/** One way to get two parts off each other: `after` goes further along the axis, by at least this much. */
interface Way {
  axis: Axis;
  before: number;
  after: number;
  /** How much further, which is less than nothing if they are far from each other already. */
  need: number;
  /** For which share of the smallest of the two the other is right before or after it. */
  facing: number;
  cost: number;
}

function readPart(places: Vec[]): Part {
  const low: Vec = [Infinity, Infinity, Infinity];
  const high: Vec = [-Infinity, -Infinity, -Infinity];
  const lines: Part["lines"] = [new Map(), new Map(), new Map()];
  for (const place of places)
    for (const axis of AXES) {
      const at = place[axis];
      low[axis] = Math.min(low[axis], at);
      high[axis] = Math.max(high[axis], at + 1);
      const key = `${place[(axis + 1) % 3]},${place[(axis + 2) % 3]}`;
      const line = lines[axis]!.get(key);
      if (!line) lines[axis]!.set(key, [at, at]);
      else if (at < line[0]) line[0] = at;
      else if (at > line[1]) line[1] = at;
    }
  const size = high.map((n, axis) => n - low[axis]!) as Vec;
  return { low, high, size, lines };
}

/** Large parts get more room than small ones, and thin ones less, of which there often are many in a row. */
function roomBetween(a: Part, b: Part, axis: Axis) {
  const thin = Math.min(a.size[axis], b.size[axis]);
  const large = Math.min(Math.max(...a.size), Math.max(...b.size));
  return Math.max(1, Math.min(MOST_ROOM, Math.sqrt(thin * large) / 2));
}

/**
 * Of all lines along the axis that the smallest of the two is on, for which share `b` would not come off `a` one way, and
 * the other way: as it would go through it there, or as only one of them is there.
 */
function hindered(a: Part, b: Part, axis: Axis): [up: number, down: number, facing: number] {
  let [few, many] = [a.lines[axis]!, b.lines[axis]!];
  const isTurned = few.size > many.size;
  if (isTurned) [few, many] = [many, few];
  let [shared, up, down] = [0, 0, 0];
  const { size } = few;
  for (const [key, one] of few) {
    const other = many.get(key);
    if (!other) continue;
    shared++;
    if (other[0] <= one[1]) up++;
    if (one[0] <= other[1]) down++;
  }
  // Beside each other is not as bad as through each other.
  const facing = shared / size;
  const beside = (1 - facing) * BESIDE;
  if (shared) [up, down] = [up / shared + beside, down / shared + beside];
  else [up, down] = [BESIDE, BESIDE];
  return isTurned ? [down, up, facing] : [up, down, facing];
}

/** The ways to get a pair off each other, with the one that takes the least first. */
function waysFor(parts: Part[], i: number, j: number, size: number): Way[] {
  const [a, b] = [parts[i]!, parts[j]!];
  return AXES.flatMap((axis) => {
    const room = roomBetween(a, b, axis);
    const [up, down, facing] = hindered(a, b, axis);
    const way = (before: number, after: number, through: number): Way => {
      const need = parts[before]!.high[axis] - parts[after]!.low[axis] + room;
      return { axis, before, after, need, facing, cost: need + (need > room ? through * size : 0) };
    };
    return [way(i, j, up), way(j, i, down)];
  }).sort((one, other) => one.cost - other.cost);
}

/** Which parts come after which along an axis, also by way of others. */
function createOrder(count: number) {
  const words = Math.ceil(count / 32);
  const after = Array.from({ length: count }, () => new Uint32Array(words));
  const has = (i: number, j: number) => (after[i]![j >> 5]! & (1 << (j & 31))) !== 0;
  return {
    /** False if it is the other way around already. */
    add(before: number, next: number) {
      if (has(next, before)) return false;
      if (has(before, next)) return true;
      for (let i = 0; i < count; i++) {
        if (i !== before && !has(i, before)) continue;
        for (let word = 0; word < words; word++) after[i]![word]! |= after[next]![word]!;
        after[i]![next >> 5]! |= 1 << (next & 31);
      }
      return true;
    },
    /** From the first to the last. */
    sorted() {
      const counts = after.map((_, i) => after.reduce((n, __, j) => n + Number(has(i, j)), 0));
      return counts.map((_, i) => i).sort((i, j) => counts[j]! - counts[i]!);
    },
  };
}

type Weighted = Array<[value: number, weight: number]>;
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const meanOf = (all: Weighted) =>
  sum(all.map(([value, weight]) => value * weight)) / sum(all.map(([, weight]) => weight));
/** Unlike the mean, this is one of the values, for a part to be exactly in line with another. */
function medianOf(all: Weighted) {
  let left = sum(all.map(([, weight]) => weight)) / 2;
  const sorted = all.toSorted(([a], [b]) => a - b);
  return (sorted.find(([, weight]) => (left -= weight) <= 0) ?? sorted.at(-1)!)[0];
}

/**
 * How far each part goes along an axis, with enough room for the `ways` along it. Parts that come off each other along
 * another axis, which are the `others`, stay in line with each other for as far as that goes.
 */
function solve(count: number, order: number[], ways: Way[], others: Way[]): number[] {
  const least = Array<number>(count).fill(0);
  const most = Array<number>(count).fill(0);
  const next = Array.from({ length: count }, (): Way[] => []);
  const last = Array.from({ length: count }, (): Way[] => []);
  for (const way of ways) {
    next[way.before]!.push(way);
    last[way.after]!.push(way);
  }
  for (const i of order)
    for (const { before, need } of last[i]!) least[i] = Math.max(least[i]!, least[before]! + need);
  for (const i of order.toReversed())
    for (const { after, need } of next[i]!) most[i] = Math.min(most[i]!, most[after]! - need);
  // In the middle of those there is enough room as well.
  const now = least.map((n, i) => (n + most[i]!) / 2);
  const partners = Array.from({ length: count }, (): Array<[part: number, weight: number]> => []);
  for (const { before, after, facing } of others) {
    if (!facing) continue;
    partners[before]!.push([after, facing]);
    partners[after]!.push([before, facing]);
  }
  for (let round = 0; round < ROUNDS; round++)
    for (const i of round % 2 ? order.toReversed() : order) {
      if (!partners[i]!.length) continue;
      const wanted = partners[i]!.map(([other, weight]): [number, number] => [now[other]!, weight]);
      const middle = round < ROUNDS / 2 ? meanOf(wanted) : medianOf(wanted);
      const low = Math.max(...last[i]!.map(({ before, need }) => now[before]! + need));
      const high = Math.min(...next[i]!.map(({ after, need }) => now[after]! - need));
      now[i] = Math.max(low, Math.min(high, middle));
    }
  return now;
}

/**
 * All copies of a part come off all copies of another along the same axis, for as far as that is needed. That is the axis
 * along which it takes the least in total: if they alternate along it, each of them adds to that.
 */
function agree(pairs: Way[][], kinds: string[]) {
  const together = new Map<string, Way[][]>();
  for (const ways of pairs) {
    const { before, after } = ways[0]!;
    const key = [kinds[before]!, kinds[after]!].sort().join("\n");
    const known = together.get(key);
    if (known) known.push(ways);
    else together.set(key, [ways]);
  }
  for (const all of together.values()) {
    if (all.length === 1) continue;
    const costs = AXES.map((axis) => {
      const most = new Map<number, number>();
      const firsts = new Set<string>();
      const [kind] = [kinds[all[0]![0]!.before]!];
      for (const ways of all) {
        const { before, after, cost } = ways.find((way) => way.axis === axis)!;
        const one = kinds[before] === kind ? before : after;
        most.set(one, Math.max(most.get(one) ?? 0, cost));
        firsts.add(kinds[before]!);
      }
      const values = [...most.values()];
      return firsts.size > 1
        ? values.reduce((total, cost) => total + cost, 0)
        : Math.max(...values);
    });
    for (const ways of all)
      if (ways[0]!.need > 0) ways.sort((a, b) => costs[a.axis]! - costs[b.axis]!);
  }
}

/**
 * How far each part goes, for parts with blocks at these places. Those of the same kind are copies. The middle of all of
 * it stays where it is.
 */
export function takeApart(places: Vec[][], kinds: string[]): Vec[] {
  const parts = places.map(readPart);
  const count = parts.length;
  const span = (of: (part: Part, axis: Axis, i: number) => [number, number]) =>
    AXES.map((axis) => {
      const ends = parts.map((part, i) => of(part, axis, i));
      return [Math.min(...ends.map(([a]) => a)), Math.max(...ends.map(([, b]) => b))];
    }) as Array<[number, number]>;
  const before = span(({ low, high }, axis) => [low[axis], high[axis]]);
  const size = Math.max(...before.map(([a, b]) => b - a));

  const pairs: Way[][] = [];
  for (let i = 0; i < count; i++)
    for (let j = i + 1; j < count; j++) pairs.push(waysFor(parts, i, j, size * 2));
  agree(pairs, kinds);
  // Those with the least choice go first.
  pairs.sort((a, b) => b[1]!.cost - b[0]!.cost - (a[1]!.cost - a[0]!.cost));
  const orders = AXES.map(() => createOrder(count));
  const chosen: Way[][] = AXES.map(() => []);
  for (const ways of pairs) {
    const way = ways.find(({ axis, before, after }) => orders[axis]!.add(before, after));
    if (way) chosen[way.axis]!.push(way);
  }
  const along = AXES.map((axis) =>
    solve(
      count,
      orders[axis]!.sorted(),
      chosen[axis]!,
      chosen.flatMap((ways, other) => (other === axis ? [] : ways)),
    ),
  );
  const now = span(({ low, high }, axis, i) => [
    low[axis] + along[axis]![i]!,
    high[axis] + along[axis]![i]!,
  ]);
  return parts.map(
    (_, i) =>
      AXES.map((axis) => {
        const [[a, b], [c, d]] = [before[axis]!, now[axis]!];
        return along[axis]![i]! - (c + d - a - b) / 2;
      }) as Vec,
  );
}
