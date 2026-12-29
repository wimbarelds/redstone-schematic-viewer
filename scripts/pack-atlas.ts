// Makes a small texture atlas with only what the app draws, out of the one with everything from misode/mcmeta.
// Most of that one is for mobs that are not in here, and it is just too large for 2048 × 2048 pixels.
import { readFile, writeFile } from "node:fs/promises";
import { crc32, deflateSync, inflateSync } from "node:zlib";

const SOURCE = "mcmeta/atlas/all";
const WIDTH = 1024;
/** How wide and high the smallest textures are. */
const CELL = 16;

/** What is drawn from the textures of entities. The rest is all blocks and items. */
const ENTITIES = [
  "armadillo/armadillo",
  "banner/banner_base",
  "bed/",
  "bell/",
  "boat/",
  "chest/",
  "conduit/base",
  "copper_golem/",
  "creeper/creeper",
  "decorated_pot/",
  "enderdragon/dragon",
  "frog/",
  "iron_golem/iron_golem",
  "minecart/",
  "piglin/piglin",
  "player/wide/steve",
  "sheep/",
  "shield/shield_base_nopattern",
  "shulker/",
  "signs/",
  "skeleton/skeleton",
  "skeleton/wither_skeleton",
  "zombie/zombie",
];
const isUsed = (id: string) =>
  /^(block|item)\//.test(id) ||
  ENTITIES.some((name) =>
    name.endsWith("/") ? id.startsWith(`entity/${name}`) : id === `entity/${name}`,
  );

interface Picture {
  width: number;
  height: number;
  /** Red, green, blue and alpha of every pixel. */
  pixels: Buffer;
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function readPng(file: Buffer): Picture {
  const [width, height] = [file.readUInt32BE(16), file.readUInt32BE(20)];
  // 8 bits for each of red, green, blue and alpha, not interlaced.
  if (file[24] !== 8 || file[25] !== 6 || file[28] !== 0)
    throw new Error("Unexpected kind of PNG.");
  const data: Buffer[] = [];
  for (let at = 8; at < file.length;) {
    const length = file.readUInt32BE(at);
    if (file.toString("latin1", at + 4, at + 8) === "IDAT")
      data.push(file.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  const lines = inflateSync(Buffer.concat(data));
  const stride = width * 4;
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = lines[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const i = y * stride + x;
      const left = x < 4 ? 0 : pixels[i - 4];
      const up = y === 0 ? 0 : pixels[i - stride];
      const corner = x < 4 || y === 0 ? 0 : pixels[i - stride - 4];
      const guess = [0, left, up, (left + up) >> 1, paeth(left, up, corner)][filter];
      pixels[i] = lines[y * (stride + 1) + 1 + x] + guess;
    }
  }
  return { width, height, pixels };
}

/** Whichever of these is closest to where they seem to be going, as PNG files have it. */
function paeth(left: number, up: number, corner: number) {
  const guess = left + up - corner;
  const [a, b, c] = [left, up, corner].map((v) => Math.abs(guess - v));
  if (a <= b && a <= c) return left;
  return b <= c ? up : corner;
}

function writePng({ width, height, pixels }: Picture): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  // Without any of the filters, as pixel art gets larger from them.
  const stride = width * 4;
  const lines = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++)
    pixels.copy(lines, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  return Buffer.concat([
    SIGNATURE,
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(lines, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

type Place = [x: number, y: number, width: number, height: number];

export async function packAtlas() {
  const all = JSON.parse(await readFile(`${SOURCE}/data.min.json`, "utf8")) as Record<
    string,
    Place
  >;
  const from = readPng(await readFile(`${SOURCE}/atlas.png`));

  const wanted = Object.entries(all)
    .filter(([id]) => isUsed(id))
    .map(([id, [x, y, width, height]]) => {
      // The frames of an animated texture are below each other: keep the first.
      const isAnimated = height > width && !id.startsWith("entity/");
      return { id, x, y, width, height: isAnimated ? width : height };
    })
    // From large to small, so that each is at a multiple of its own size. Seen from afar, textures are blended with
    // what is next to them, and this keeps those in the same square to themselves.
    .sort((a, b) => b.height - a.height || b.width - a.width || (a.id < b.id ? -1 : 1));

  const places: Record<string, Place> = {};
  const taken = new Set<string>();
  /** The squares of the smallest textures that something at this place takes up. */
  const squares = (left: number, top: number, width: number, height: number) => {
    const all: string[] = [];
    for (let x = left; x < left + width; x += CELL)
      for (let y = top; y < top + height; y += CELL) all.push(`${x},${y}`);
    return all;
  };
  // In the corner is what is drawn for a texture that does not exist.
  taken.add("0,0");
  const spots = wanted.map((texture) => {
    const { width, height } = texture;
    for (let top = 0; ; top += height)
      for (let left = 0; left + width <= WIDTH; left += width) {
        const needed = squares(left, top, width, height);
        if (needed.some((square) => taken.has(square))) continue;
        for (const square of needed) taken.add(square);
        return { ...texture, left, top };
      }
  });
  const height = Math.max(...spots.map((spot) => spot.top + spot.height));
  const pixels = Buffer.alloc(WIDTH * height * 4);
  for (let y = 0; y < CELL; y++)
    for (let x = 0; x < CELL; x++)
      if (x < 8 === y < 8) pixels.set([0, 0, 0, 255], (y * WIDTH + x) * 4);
      else pixels.set([248, 0, 248, 255], (y * WIDTH + x) * 4);
  for (const { id, x, y, width, height: rows, left: toX, top: toY } of spots) {
    places[id] = [toX, toY, width, rows];
    for (let row = 0; row < rows; row++) {
      const start = ((y + row) * from.width + x) * 4;
      from.pixels.copy(pixels, ((toY + row) * WIDTH + toX) * 4, start, start + width * 4);
    }
  }
  // The colour of what cannot be seen only takes up space.
  for (let i = 0; i < pixels.length; i += 4) if (pixels[i + 3] === 0) pixels.fill(0, i, i + 3);

  await writeFile("mcmeta/atlas/packed.png", writePng({ width: WIDTH, height, pixels }));
  await writeFile("mcmeta/atlas/packed.json", JSON.stringify(places));
  await writeFile("mcmeta/atlas/loader.png", writePng(iconTextures(from, all)));
  console.log(`mcmeta/atlas/packed.png: ${wanted.length} textures, ${WIDTH} × ${height}`);
}

/** Plains, where grass is the colour that everyone knows. */
const GRASS = [0x91, 0xbd, 0x59];
/** Below each other in the picture for the loading icon, which loader.css counts on. */
const ICON: Array<{ id: string; tinted?: boolean; under?: string }> = [
  { id: "block/grass_block_top", tinted: true },
  { id: "block/grass_block_side_overlay", tinted: true, under: "block/grass_block_side" },
  { id: "block/cobblestone" },
  { id: "block/piston_top" },
  { id: "block/piston_side" },
];

/** The few textures of the loading icon, which is there before the atlas is. */
function iconTextures(from: Picture, places: Record<string, Place>): Picture {
  const pixels = Buffer.alloc(CELL * CELL * 4 * ICON.length);
  const read = (id: string, x: number, y: number) => {
    const [left, top] = places[id];
    const at = ((top + y) * from.width + left + x) * 4;
    return [...from.pixels.subarray(at, at + 4)];
  };
  ICON.forEach(({ id, tinted, under }, n) => {
    for (let y = 0; y < CELL; y++)
      for (let x = 0; x < CELL; x++) {
        let colour = read(id, x, y);
        if (tinted) colour = colour.map((v, i) => (i < 3 ? Math.round((v * GRASS[i]) / 255) : v));
        if (under && colour[3] === 0) colour = read(under, x, y);
        pixels.set(colour, ((n * CELL + y) * CELL + x) * 4);
      }
  });
  return { width: CELL, height: CELL * ICON.length, pixels };
}

if (import.meta.main) await packAtlas();
