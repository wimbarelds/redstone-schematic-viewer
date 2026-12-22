// Downloads block models and the texture atlas from misode/mcmeta.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const MCMETA = "https://raw.githubusercontent.com/misode/mcmeta/";
const files = {
  "summary/blocks/data.min.json": "mcmeta/summary/blocks/data.min.json",
  "summary/assets/block_definition/data.min.json":
    "mcmeta/summary/assets/block_definition/data.min.json",
  "summary/assets/model/data.min.json": "mcmeta/summary/assets/model/data.min.json",
  "summary/assets/item_definition/data.min.json":
    "mcmeta/summary/assets/item_definition/data.min.json",
  "atlas/all/data.min.json": "mcmeta/atlas/all/data.min.json",
  "atlas/all/atlas.png": "public/atlas.png",
};

for (const [source, target] of Object.entries(files)) {
  const res = await fetch(MCMETA + source);
  if (!res.ok) throw new Error(`${source}: HTTP ${res.status}`);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, Buffer.from(await res.arrayBuffer()));
  console.log(target);
}
