// Makes blocks darker in the corners where they meet, the way the game does with smooth lighting.
import { PER_CORNER, type Attribute, type Quads, type Shape } from "./block-shapes";

/** The place of a block next to another in the bits of `fullAround`. */
const bitOf = (x: number, y: number, z: number) => 1 << ((x + 1) * 9 + (y + 1) * 3 + z + 1);
/** How much light a full block takes away from each corner it touches. */
const EACH = 0.2;
const EDGE = 0.001;

/** Which of the 26 blocks around a block are full ones, one bit for each of them. */
export function fullAround(isFull: (x: number, y: number, z: number) => boolean | undefined) {
  let full = 0;
  for (let x = -1; x <= 1; x++)
    for (let y = -1; y <= 1; y++)
      for (let z = -1; z <= 1; z++) if ((x || y || z) && isFull(x, y, z)) full |= bitOf(x, y, z);
  return full;
}

/** Sets how dark the corners of a block's quads are, which were already placed in a larger list. */
export function darken(shape: Shape, to: Quads, at: number, full: number) {
  const { pos, normal } = shape;
  const dark = [0, 0, 0, 0];
  for (let quad = 0; quad < shape.count; quad++) {
    if (!shape.darkens[quad]) continue;
    const start = quad * 12;
    const axis = [0, 1, 2].find((i) => Math.abs(normal[start + i]) > 1 - EDGE);
    if (axis === undefined) continue;
    const [across, along] = [(axis + 1) % 3, (axis + 2) % 3];
    const out = Math.sign(normal[start + axis]);
    // What stands on the side it faces makes it darker, or what is beside the block if it is further in.
    const isOutside = out > 0 ? pos[start + axis] > 1 - EDGE : pos[start + axis] < EDGE;

    const isFull = (a: number, b: number) => {
      const beside = [0, 0, 0];
      beside[axis] = isOutside ? out : 0;
      beside[across] = a;
      beside[along] = b;
      return Boolean(full & bitOf(beside[0], beside[1], beside[2]));
    };
    const inCorner = (a: number, b: number) => {
      const sides = Number(isFull(a, 0)) + Number(isFull(0, b));
      // Behind two blocks, it is as dark as if there is a third.
      return EACH * (sides === 2 ? 3 : sides + Number(isFull(a, b)));
    };
    const [a0b0, a0b1, a1b0, a1b1] = [
      inCorner(-1, -1),
      inCorner(-1, 1),
      inCorner(1, -1),
      inCorner(1, 1),
    ];
    if (!a0b0 && !a0b1 && !a1b0 && !a1b1) continue;
    for (let corner = 0; corner < 4; corner++) {
      const a = pos[start + corner * 3 + across];
      const b = pos[start + corner * 3 + along];
      dark[corner] = (1 - a) * ((1 - b) * a0b0 + b * a0b1) + a * ((1 - b) * a1b0 + b * a1b1);
    }
    to.dark.set(dark, (at + quad) * 4);
    // It is drawn as two triangles, which should meet between the two brightest corners.
    if (dark[0] + dark[2] > dark[1] + dark[3] + EDGE) turn(to, at + quad);
  }
}

/** Lets a quad start at its next corner. */
function turn(quads: Quads, quad: number) {
  for (const name in PER_CORNER) {
    const list = quads[name as Attribute];
    const size = PER_CORNER[name as Attribute];
    const start = quad * 4 * size;
    const first = list.slice(start, start + size);
    list.copyWithin(start, start + size, start + 4 * size);
    list.set(first, start + 3 * size);
  }
}
