// Downloads block models and the texture atlas from misode/mcmeta.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { packAtlas } from "./pack-atlas.ts";

const MCMETA = "https://raw.githubusercontent.com/misode/mcmeta/";
// Pinned, so that a new Minecraft version cannot change or break a build by itself.
// To update, change this, run `vp run assets`, then test.
const VERSION = "26.4.1";
const files = {
  "summary/blocks/data.min.json": "mcmeta/summary/blocks/data.min.json",
  "summary/assets/block_definition/data.min.json":
    "mcmeta/summary/assets/block_definition/data.min.json",
  "summary/assets/model/data.min.json": "mcmeta/summary/assets/model/data.min.json",
  "summary/assets/item_definition/data.min.json":
    "mcmeta/summary/assets/item_definition/data.min.json",
  "atlas/all/data.min.json": "mcmeta/atlas/all/data.min.json",
  "atlas/all/atlas.png": "mcmeta/atlas/all/atlas.png",
};

for (const [source, target] of Object.entries(files)) {
  // mcmeta tags each version of each branch, such as "26.4-atlas".
  const [branch, ...path] = source.split("/");
  const res = await fetch(`${MCMETA}${VERSION}-${branch}/${path.join("/")}`);
  if (!res.ok) throw new Error(`${source}: HTTP ${res.status}`);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, Buffer.from(await res.arrayBuffer()));
  console.log(target);
}

await packAtlas();
