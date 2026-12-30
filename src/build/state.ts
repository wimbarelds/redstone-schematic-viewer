/** Where you are in a schematic while you build, and what is selected. Parts go by their path: see parts-model.ts. */
export interface BuildState {
  /** The part that you look inside, or "" for all of it. */
  inside: string;
  /** Of what is repeated, the copy that is on show inside it. */
  chosen: Map<string, number>;
  /** What is selected, with what was last. */
  selected: string[];
  /** The rows of the tree that are unfolded. */
  open: Set<string>;
  /** The slice whose cells are being edited, which is then the part that you are inside of. `from` is where you were. */
  slice?: { path: string; layer: number; from: string };
}

export const newBuildState = (): BuildState => ({
  inside: "",
  chosen: new Map(),
  selected: [],
  open: new Set(),
});
