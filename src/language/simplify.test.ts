import { expect, test } from "vite-plus/test";
import { entries, resolveLibraryDocument } from "../library/catalog";
import { resolveBlocks } from "../minecraft/blocks";
import { isItem } from "../minecraft/items";
import { blockstateProperties, isBlock } from "../minecraft/resources";
import { composeDocument, type ComposedScene } from "./compose";
import { parseDocument } from "./parser";
import { simplify, valuesToTry } from "./simplify";

const compose = (source: string, paramOverrides = {}) =>
  composeDocument(parseDocument(source, { isBlock }), {
    paramOverrides,
    resolveSchematic: (path) => resolveLibraryDocument(path, isBlock),
    isBlock,
    isItem,
    statesOf: blockstateProperties,
  });

/** What is drawn, from the corner of the first block, with the states that a block has in the game. */
function drawn({ cells, size }: ComposedScene) {
  const blocks = resolveBlocks(cells, size).blocks.filter(({ id }) => id !== "air");
  const from = [0, 1, 2].map((axis) =>
    blocks.reduce((least, { pos }) => Math.min(least, pos[axis]!), Infinity),
  );
  // Two frogs in a boat are the same but for their seats.
  const seen = new Map<string, number>();
  return new Map(
    blocks.map(({ pos, id, properties }) => {
      const place = `${pos.map((at, axis) => at - from[axis]!).join()} ${id}`;
      seen.set(place, (seen.get(place) ?? 0) + 1);
      return [`${place} ${seen.get(place)}`, properties];
    }),
  );
}

for (const { path, text } of entries) {
  test(`the simple form of "${path}" gives the same blocks and notes`, () => {
    const scene = compose(text);
    for (const values of [{}, ...valuesToTry(scene.params)]) {
      const original = compose(text, values);
      const simple = simplify(original);
      const again = compose(simple);
      expect([...again.errors, ...again.warnings]).toEqual([]);
      expect(simplify(again)).toBe(simple);
      const [before, after] = [drawn(original), drawn(again)];
      expect(after.size).toBe(before.size);
      const different = [...before].filter(([place, properties]) =>
        Object.entries(properties).some(([name, value]) => after.get(place)?.[name] !== value),
      );
      expect(different).toEqual([]);
    }
  });
}

test("how it is written makes no difference to the simple form", () => {
  const plain = `legend:
  H = hopper
  S = stone

build:
  slice { plane: xy }:
    | S 1 | H:e |
    | S   | S 2 |

notes:
  1 = First
  2 = Second
`;
  const other = `legend:
  Stone = stone
  Hop = hopper

subcomponent "tower" { stack: y }:
  slice as "top" { plane: xz }:
    | . | Stone 7 | Hop[facing=east] | . |
  slice as "bottom" { plane: xz }:
    | . | Stone | Stone 3 | . |

build:
  insert "tower" { at: [4, 2, 0] }

notes:
  3 = Second
  7 = First
`;
  expect(compose(other).errors).toEqual([]);
  expect(simplify(compose(other))).toBe(simplify(compose(plain)));
  expect(simplify(compose(plain))).toBe(`legend:
  hopper = hopper
  stone = stone

build:
  slice { plane: xz }:
    | stone 1 | hopper[enabled=true,facing=east] |

    | stone | stone 2 |

notes:
  1 = First
  2 = Second
`);
});

test("a frame can hold a certain potion", () => {
  const frames = (item: string) =>
    compose(`legend:
  If = item_frame
  S  = stone

build:
  slice { plane: xz }:
    | If:u=${item} | S+If:e=${item} |
`);
  const scene = frames("splash_potion[potion_contents=fire_resistance]");
  expect(scene.errors).toEqual([]);
  const drawnFrames = resolveBlocks(scene.cells, scene.size).blocks.filter(
    ({ id }) => id === "item_frame",
  );
  expect(drawnFrames.map(({ properties }) => properties)).toMatchObject([
    { facing: "up", item: "splash_potion", potion_contents: "fire_resistance" },
    { facing: "east", item: "splash_potion", potion_contents: "fire_resistance" },
  ]);
  expect(simplify(compose(simplify(scene)))).toBe(simplify(scene));
  expect(simplify(scene)).toContain(
    "| item_frame:u=splash_potion[potion_contents=fire_resistance] | stone+item_frame:e=splash_potion[potion_contents=fire_resistance] |",
  );
  expect(frames("potion[potion_contents=fire]").errors[0]?.message).toContain(
    '"fire" is not a potion.',
  );
  expect(frames("stick[potion_contents=healing]").errors[0]?.message).toContain('not "stick"');
});

test("an inventory says what is in a potion", () => {
  const inventory = (slots: string) =>
    compose(`legend:
  Ch = chest

build:
  slice { plane: xz }:
    | Ch:n 1 |

notes:
  1 = { inventory: [${slots}] }
`);
  const infested = "splash_potion[potion_contents=infested]";
  const scene = inventory(`"${infested}", stack("${infested}", 2, 1), "potion:3"`);
  expect(scene.errors).toEqual([]);
  const stack = { id: "splash_potion", potion: "infested", count: 1 };
  expect(scene.notes.get(1)?.inventory).toEqual([stack, stack, stack, { id: "potion", count: 3 }]);
  expect(simplify(compose(simplify(scene)))).toBe(simplify(scene));
  expect(simplify(scene)).toContain(`"${infested}:1"`);

  const title = "Splash Potion of Infestation";
  const titled = inventory(`"${title}:2", item\`${title}\`, "Jack o'Lantern", id\`stick:3\``);
  expect(titled.errors).toEqual([]);
  expect(titled.notes.get(1)?.inventory).toEqual([
    { ...stack, count: 2 },
    stack,
    { id: "jack_o_lantern", count: 1 },
    { id: "stick", count: 3 },
  ]);

  const message = (slot: string) => inventory(`"${slot}"`).errors[0]?.message;
  expect(message("splash_potion[potion_contents=infestation]")).toContain(
    '"infestation" is not a potion.',
  );
  expect(message("splash_potion[infested]")).toContain("splash_potion[potion_contents=infested]");
  expect(message("stick[potion_contents=infested]")).toContain('and not "stick"');
});
