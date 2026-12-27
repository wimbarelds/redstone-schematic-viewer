// deepslate only draws heads that stand on a block, so those on a wall get a model here. Piglin and dragon heads
// have shapes of their own and are left out.

type Json = Record<string, any>;

/** Texture and height of each head's skin: 64×32 or 64×64. */
const HEADS: Record<string, [texture: string, height: 32 | 64]> = {
  skeleton_wall_skull: ["skeleton/skeleton", 32],
  wither_skeleton_wall_skull: ["skeleton/wither_skeleton", 32],
  creeper_wall_head: ["creeper/creeper", 32],
  zombie_wall_head: ["zombie/zombie", 64],
  player_wall_head: ["player/wide/steve", 64],
};

const modelName = (id: string) => `minecraft:block/${id}`;

/** Modelled facing south: the head hangs on the block to the north. */
function model(texture: string, height: number): Json {
  const row = 128 / height;
  const face = (u1: number, u2: number, v: number) => ({
    uv: [u1, v * row, u2, (v + 1) * row],
    texture: "#skin",
  });
  return {
    textures: { skin: `minecraft:entity/${texture}` },
    elements: [
      {
        from: [4, 4, 0],
        to: [12, 12, 8],
        faces: {
          north: face(6, 8, 1),
          east: face(2, 0, 1),
          south: face(2, 4, 1),
          west: face(6, 4, 1),
          up: face(2, 4, 0),
          down: face(4, 6, 0),
        },
      },
    ],
  };
}

export const skullModels: Array<[string, Json]> = Object.entries(HEADS).map(([id, skin]) => [
  modelName(id),
  model(...skin),
]);

export const skullDefinitions: Array<[string, Json]> = Object.keys(HEADS).map((id) => {
  const variants = Object.fromEntries(
    ["south", "west", "north", "east"].map((facing, turn) => [
      `facing=${facing}`,
      { model: modelName(id), y: turn * 90 },
    ]),
  );
  return [id, { variants }];
});
