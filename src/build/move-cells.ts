// Moving the cells that are selected in a slice, and what happens to the blocks that are there already.
import { EMPTY, isEmpty, type GridCell } from "./edits";

export type Place = [row: number, col: number];

export interface MoveOptions {
  /** For blocks that are there already: they go, they go to where there is room now, or they stay instead of what lands there. */
  how: "replace" | "swap" | "keep";
  /** Empty cells of the selection count too, so that what they land on goes as well. */
  withEmpty: boolean;
}

export const keyOf = (row: number, col: number) => `${row},${col}`;

/** The places that blocks are moved to, and that have others already. With `withEmpty` also those of empty cells. */
export function inTheWay(
  cellAt: (row: number, col: number) => GridCell,
  places: Place[],
  [down, right]: Place,
  withEmpty = false,
): Place[] {
  const moving = places.filter((place) => withEmpty || !isEmpty(cellAt(...place)));
  const from = new Set(moving.map((place) => keyOf(...place)));
  return moving
    .map(([row, col]): Place => [row + down, col + right])
    .filter((place) => !from.has(keyOf(...place)) && !isEmpty(cellAt(...place)));
}

/** What each cell becomes that is different after a move, by its place. */
export function moveCells(
  cellAt: (row: number, col: number) => GridCell,
  places: Place[],
  by: Place,
  { how, withEmpty }: MoveOptions,
): Map<string, GridCell> {
  const [down, right] = by;
  const to = ([row, col]: Place): Place => [row + down, col + right];
  const moving = places.filter(
    (place) => (withEmpty && how !== "keep") || !isEmpty(cellAt(...place)),
  );
  const targets = new Set(moving.map((place) => keyOf(...to(place))));
  const after = new Map(moving.map((place) => [keyOf(...place), EMPTY]));
  if (how === "swap")
    for (const [row, col] of inTheWay(cellAt, moving, by, true)) {
      let free: Place = [row - down, col - right];
      while (targets.has(keyOf(...free))) free = [free[0] - down, free[1] - right];
      after.set(keyOf(...free), cellAt(row, col));
    }
  const stays = new Set(
    how === "keep" ? inTheWay(cellAt, moving, by).map((place) => keyOf(...place)) : [],
  );
  for (const place of moving) {
    const key = keyOf(...to(place));
    if (!stays.has(key)) after.set(key, cellAt(...place));
  }
  return after;
}
