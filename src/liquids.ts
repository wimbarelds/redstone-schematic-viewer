// deepslate draws every water and lava block with a flat top, so a stream looks like a staircase with gaps between
// the steps. In game the corners of a block meet those of the blocks around it.
import { Vector } from "deepslate";
import type { Quad, Structure } from "deepslate";
import type { Vec } from "./blocks";

type Liquid = "water" | "lava";

/** What is at a place: a liquid and how high it stands, a block that holds liquids back, or neither. */
export type Content = { liquid: Liquid; height: number } | "solid" | undefined;

const PASSABLE =
  /(^|_)(air|torch|wire|repeater|comparator|rail|lever|button|carpet|sheep|frog|golem|minecart|item_frame|tripwire|sapling|vine)$/;

export function contentOf(id: string, properties: Record<string, string>): Content {
  if (id === "water" || id === "lava") {
    const level = Number(properties.level ?? 0);
    return { liquid: id, height: (level < 8 ? 8 - level : 8) / 9 };
  }
  if (id === "bubble_column" || properties.waterlogged === "true")
    return { liquid: "water", height: 8 / 9 };
  return PASSABLE.test(id) ? undefined : "solid";
}

/** How high a liquid stands at a corner of its block, `side` being 0 or 1 along x and z. */
export function cornerHeight(
  at: (pos: Vec) => Content,
  [x, y, z]: Vec,
  side: [x: number, z: number],
): number {
  const self = at([x, y, z]);
  if (typeof self !== "object") return 0;
  const { liquid } = self;
  const isSame = (content: Content) => typeof content === "object" && content.liquid === liquid;
  /** Undefined for a block that holds the liquid back, as that does not count. */
  const heightAt = (dx: number, dz: number) => {
    const content = at([x + dx, y, z + dz]);
    if (isSame(content))
      return isSame(at([x + dx, y + 1, z + dz])) ? 1 : (content as { height: number }).height;
    return content === "solid" ? undefined : 0;
  };
  const [dx, dz] = side.map((s) => (s ? 1 : -1));
  const beside = [heightAt(dx, 0), heightAt(0, dz)];
  const heights = [heightAt(0, 0), ...beside];
  if (beside.some((h) => h)) heights.push(heightAt(dx, dz));
  if (heights.includes(1)) return 1;
  let sum = 0;
  let weights = 0;
  for (const height of heights) {
    if (height === undefined) continue;
    // Sources pull the surface up to their own height.
    const weight = height >= 0.8 ? 10 : 1;
    sum += height * weight;
    weights += weight;
  }
  return sum / weights;
}

/** Moves the tops of the liquids among these quads to where they meet. True if there were any. */
export function slopeLiquids(quads: Quad[], structure: Structure): boolean {
  const known = new Map<string, Content>();
  const at = (pos: Vec) => {
    const key = pos.join();
    if (!known.has(key)) {
      const state = structure.getBlock(pos)?.state;
      known.set(key, state && contentOf(state.getName().path, state.getProperties()));
    }
    return known.get(key);
  };
  let found = false;
  for (const quad of quads) {
    const block = quad.v1.blockPos;
    if (!block) continue;
    const pos: Vec = [block.x, block.y, block.z];
    const name = structure.getBlock(pos)?.state.getName().path;
    if (name !== "water" && name !== "lava" && name !== "bubble_column") continue;
    let moved = false;
    quad.forEach((vertex) => {
      const { x, y, z } = vertex.pos;
      const height = y - pos[1];
      // At full height there is something on top of it.
      if (height < 0.01 || height > 0.99) return;
      const corner = cornerHeight(at, pos, [Math.round(x - pos[0]), Math.round(z - pos[2])]);
      vertex.pos = new Vector(x, pos[1] + corner, z);
      moved = true;
    });
    if (!moved) continue;
    const normal = quad.normal();
    quad.forEach((vertex) => (vertex.normal = normal));
    found = true;
  }
  return found;
}
