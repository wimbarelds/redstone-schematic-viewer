export type Direction = "up" | "down" | "north" | "east" | "south" | "west";

/** The sides of a block that are hidden by what is next to it. */
export type Cull = Partial<Record<Direction, boolean>>;

/** Those sides as they are on the model, before it is turned this many degrees. */
export function rotateCull(cull: Cull, x: number, y: number): Cull {
  let { up, down, north, east, south, west } = cull;
  if (y === 90) [north, east, south, west] = [east, south, west, north];
  else if (y === 180) [north, east, south, west] = [south, west, north, east];
  else if (y === 270) [north, east, south, west] = [west, north, east, south];

  if (x === 90) [up, north, down, south] = [north, down, south, up];
  else if (x === 180) [up, north, down, south] = [down, south, up, north];
  else if (x === 270) [up, north, down, south] = [south, up, north, down];
  return { up, down, north, east, south, west };
}
