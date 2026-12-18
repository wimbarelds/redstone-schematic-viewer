// Minecarts are entities in game, and deepslate only draws blocks. Each cart is therefore registered as a
// made-up block whose model is the cart, plus the model of whatever rail it shares its cell with.

export const RAILS = new Set(["rail", "powered_rail", "detector_rail", "activator_rail"]);
export const CARTS = new Set([
  "minecart",
  "chest_minecart",
  "hopper_minecart",
  "furnace_minecart",
  "tnt_minecart",
]);

type Json = Record<string, any>;
type Uv = [number, number, number, number];
type Vec = [number, number, number];

/** A region of the 64×32 cart texture, given in pixels, as model UV coordinates (0 to 16). */
const skin = (x: number, y: number, width: number, height: number) => ({
  uv: [x / 4, y / 2, (x + width) / 4, (y + height) / 2] as Uv,
  texture: "#cart",
});

const face = (texture: string) => ({ uv: [0, 0, 16, 16] as Uv, texture });
const box = (from: Vec, to: Vec, faces: Json) => ({ from, to, faces });

const inside = skin(2, 2, 16, 8);
const outside = skin(20, 2, 16, 8);
const rim = skin(2, 0, 16, 2);
const end = skin(0, 2, 2, 8);

// 20 pixels long (east-west) and 16 wide, like the in-game model.
const body = [
  box([-2, 1, 0], [18, 3, 16], {
    up: skin(2, 12, 20, 16),
    down: skin(24, 12, 20, 16),
    north: skin(2, 10, 20, 2),
    south: skin(2, 10, 20, 2),
    west: skin(0, 12, 2, 16),
    east: skin(0, 12, 2, 16),
  }),
  box([0, 3, 0], [16, 11, 2], {
    north: outside,
    south: inside,
    up: rim,
    down: rim,
    west: end,
    east: end,
  }),
  box([0, 3, 14], [16, 11, 16], {
    north: inside,
    south: outside,
    up: rim,
    down: rim,
    west: end,
    east: end,
  }),
  box([-2, 3, 0], [0, 11, 16], {
    west: outside,
    east: inside,
    up: rim,
    down: rim,
    north: end,
    south: end,
  }),
  box([16, 3, 0], [18, 11, 16], {
    east: outside,
    west: inside,
    up: rim,
    down: rim,
    north: end,
    south: end,
  }),
];

/** The block riding in the cart. */
function cargo(top: string, side: string, front = side) {
  return box([2, 3, 2], [14, 15, 14], {
    up: face(top),
    down: face(top),
    north: face(side),
    south: face(front),
    west: face(side),
    east: face(side),
  });
}

const block = (name: string) => "minecraft:block/" + name;

const CARGO: Record<string, ReturnType<typeof box> | undefined> = {
  chest_minecart: cargo("#top", "#side"),
  hopper_minecart: cargo("#top", "#side"),
  furnace_minecart: cargo("#top", "#side", "#front"),
  tnt_minecart: cargo("#top", "#side"),
};

const TEXTURES: Record<string, Record<string, string>> = {
  chest_minecart: { top: block("oak_planks"), side: block("oak_planks") },
  hopper_minecart: { top: block("hopper_inside"), side: block("hopper_outside") },
  furnace_minecart: {
    top: block("furnace_top"),
    side: block("furnace_side"),
    front: block("furnace_front"),
  },
  tnt_minecart: { top: block("tnt_top"), side: block("tnt_side") },
};

/** How far above the bottom of its cell the cart's floor is, in pixels. */
const HEIGHTS = { ground: 0, rail: 2.5, slope: 10 };
type Height = keyof typeof HEIGHTS;

const modelName = (id: string, height: Height) => `minecraft:block/${id}_${height}`;

/** The models of one cart, by name: one for each height it can stand at. */
export function cartModels(id: string): Array<[string, Json]> {
  const extra = CARGO[id];
  const elements = extra ? [...body, extra] : body;
  const textures = { cart: "minecraft:entity/minecart/minecart", ...TEXTURES[id] };
  return Object.entries(HEIGHTS).map(([height, lift]) => {
    // The elements above are drawn with the floor 1 pixel up.
    const raise = ([x, y, z]: Vec): Vec => [x, y + lift - 1, z];
    const raised = elements.map((e) => ({ ...e, from: raise(e.from), to: raise(e.to) }));
    return [modelName(id, height as Height), { textures, elements: raised }];
  });
}

/** A multipart block state: the cart along either axis, on top of any rail state (or none). */
export function cartDefinition(id: string, blockStates: Json): Json {
  const multipart: Json[] = [];
  const addCart = (when: Json, height: Height) => {
    const model = modelName(id, height);
    multipart.push({ when: { ...when, axis: "x" }, apply: { model } });
    multipart.push({ when: { ...when, axis: "z" }, apply: { model, y: 90 } });
  };
  addCart({ rail: "none" }, "ground");
  for (const rail of RAILS) {
    for (const [key, apply] of Object.entries<Json>(blockStates[rail].variants)) {
      const when = Object.fromEntries(key.split(",").map((part) => part.split("=")));
      multipart.push({ when: { rail, ...when }, apply });
      addCart({ rail, ...when }, when.shape.startsWith("ascending") ? "slope" : "rail");
    }
  }
  return { multipart };
}
