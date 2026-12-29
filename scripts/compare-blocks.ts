// Tells what is different between the blocks of two versions of a schematic, with the same changes taken together.

/** The blocks that `listBlocks` gives, with for each kind the places where it is: "0,1,2 0,1,3". */
export type PackedBlocks = Record<string, string>;

export interface Difference {
  text: string;
  /** Where this is, in the coordinates of the version after it, or before it for what is gone. */
  places: string[];
}

type Vec = [number, number, number];
const readPlace = (place: string) => place.split(",").map(Number) as Vec;

export function packBlocks(blocks: Map<string, string>): PackedBlocks {
  const packed = new Map<string, string[]>();
  for (const [place, block] of blocks) packed.set(block, [...(packed.get(block) ?? []), place]);
  return Object.fromEntries([...packed].map(([block, places]) => [block, places.join(" ")]));
}

const unpack = (packed: PackedBlocks) =>
  new Map(
    Object.entries(packed).flatMap(([block, places]) =>
      places.split(" ").map((place) => [place, block] as const),
    ),
  );

/** How far all of it has moved. That is no change by itself, and would make every block look like one. */
function findShift(before: Map<string, string>, after: Map<string, string>): Vec {
  const cornersOf = (blocks: Map<string, string>) => {
    const [from, to]: [Vec, Vec] = [
      [Infinity, Infinity, Infinity],
      [-Infinity, -Infinity, -Infinity],
    ];
    for (const place of blocks.keys())
      readPlace(place).forEach((v, axis) => {
        from[axis] = Math.min(from[axis]!, v);
        to[axis] = Math.max(to[axis]!, v);
      });
    return [from, to] as const;
  };
  const [a, b] = [cornersOf(before), cornersOf(after)];
  // It can have grown at either side, along each axis.
  const [xs, ys, zs] = [0, 1, 2].map((axis) => [
    ...new Set([0, b[0][axis]! - a[0][axis]!, b[1][axis]! - a[1][axis]!]),
  ]);
  let best: { shift: Vec; same: number } = { shift: [0, 0, 0], same: -1 };
  for (const x of xs!)
    for (const y of ys!)
      for (const z of zs!) {
        const shift: Vec = [x, y, z];
        let same = 0;
        for (const [place, block] of before) if (after.get(move(place, shift)) === block) same++;
        if (same > best.same) best = { shift, same };
      }
  return best.shift;
}

const move = (place: string, shift: Vec) =>
  readPlace(place)
    .map((v, axis) => v + shift[axis]!)
    .join();

const arrow = (before: string, after: string) => `${before} -> ${after}`;

function readBlock(text: string) {
  const [, id = text, states = ""] = text.match(/^([^[=]+)\[(.*)\]$/) ?? [];
  const pairs = states
    ? states.split(",").map((state) => state.split("=") as [string, string])
    : [];
  return { id, states: new Map(pairs) };
}

/** What is different between two blocks: only the states that are, and only those that both can have. */
function compareBlock(before: string, after: string): string {
  const [a, b] = [readBlock(before), readBlock(after)];
  const states = [...a.states]
    .filter(([name, value]) => b.states.has(name) && b.states.get(name) !== value)
    .map(([name, value]) => `${name} ${arrow(value, b.states.get(name)!)}`);
  const id = a.id === b.id ? a.id : arrow(a.id, b.id);
  return states.length ? `${id}: ${states.join(", ")}` : id;
}

/** What is different between two notes: their text, and each kind of slot or passenger that is another. */
function compareNote(before: string, after: string): string[] {
  const read = (note: string) => {
    const [, kind = "", list = "", text = ""] =
      note.match(/^(?:\{ (\w+): \[(.*)\] \} ?)?(.*)$/s) ?? [];
    return { kind, list: list.split(", "), text };
  };
  const [a, b] = [read(before), read(after)];
  if (a.kind !== b.kind || a.list.length !== b.list.length) return [`note ${arrow(before, after)}`];
  const slots = a.list.flatMap((slot, i) => (slot === b.list[i] ? [] : [arrow(slot, b.list[i]!)]));
  return [
    ...[...new Set(slots)].map((slot) => `${a.kind}: ${slot}`),
    ...(a.text === b.text ? [] : [`note ${arrow(`"${a.text}"`, `"${b.text}"`)}`]),
  ];
}

function compareCell(before: string, after: string): string[] {
  const [[a = "", ...notesA], [b = "", ...notesB]] = [before.split("\n"), after.split("\n")];
  const texts: string[] = [];
  if (a !== b) {
    // What rides in a cell or hangs in it comes after a plus.
    const [partsA, partsB] = [a.split("+"), b.split("+")];
    if (partsA.length === partsB.length)
      partsA.forEach((part, i) => {
        if (part !== partsB[i]) texts.push(compareBlock(part, partsB[i]!));
      });
    else texts.push(arrow(a, b));
  }
  const gone = notesA.filter((note) => !notesB.includes(note));
  const added = notesB.filter((note) => !notesA.includes(note));
  if (gone.length === 1 && added.length === 1) texts.push(...compareNote(gone[0]!, added[0]!));
  else if (gone.length && added.length)
    texts.push(`note ${arrow(gone.join(" / "), added.join(" / "))}`);
  else if (gone.length) texts.push(`note gone: ${gone.join(" / ")}`);
  else if (added.length) texts.push(`note added: ${added.join(" / ")}`);
  return texts;
}

/** The differences between two versions, those in the most places first. */
export function compareBlocks(before: PackedBlocks, after: PackedBlocks): Difference[] {
  const [old, now] = [unpack(before), unpack(after)];
  const shift = findShift(old, now);
  const found = new Map<string, string[]>();
  const add = (text: string, place: string) => {
    const places = found.get(text);
    if (places) places.push(place);
    else found.set(text, [place]);
  };
  const kept = new Set<string>();
  for (const [place, block] of old) {
    const moved = move(place, shift);
    const other = now.get(moved);
    kept.add(moved);
    if (other === undefined) add(`gone: ${block.replaceAll("\n", " / ")}`, place);
    else if (other !== block) for (const text of compareCell(block, other)) add(text, moved);
  }
  for (const [place, block] of now)
    if (!kept.has(place)) add(`added: ${block.replaceAll("\n", " / ")}`, place);
  return [...found]
    .map(([text, places]) => ({ text, places }))
    .sort((a, b) => b.places.length - a.places.length);
}
