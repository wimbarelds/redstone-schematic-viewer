// Going to where a name was defined, and back again: the places in between, in this schematic and others.

export interface Place<Entry> {
  /** The tab that it is in, if that is still open. */
  tab?: string;
  /** The schematic, to open again. None for a text that is not in the library. */
  entry?: Entry;
  start: number;
  end: number;
}

/** `show` goes to a place, unless that is not possible or not wanted. */
export function createNavigation<Entry>(
  here: () => Place<Entry>,
  show: (place: Place<Entry>) => Promise<boolean>,
) {
  const back: Array<Place<Entry>> = [];
  const forward: Array<Place<Entry>> = [];

  async function step(from: Array<Place<Entry>>, onto: Array<Place<Entry>>) {
    const place = from.at(-1);
    if (!place) return;
    const now = here();
    if (!(await show(place))) return;
    from.pop();
    onto.push(now);
  }

  return {
    async go(place: Place<Entry>) {
      const now = here();
      if (!(await show(place))) return;
      back.push(now);
      forward.length = 0;
    },
    canGo: (by: -1 | 1) => (by < 0 ? back : forward).length > 0,
    step: (by: -1 | 1) => (by < 0 ? step(back, forward) : step(forward, back)),
    /** Forgets the places in a text that is gone. */
    forget(isGone: (place: Place<Entry>) => boolean) {
      for (const list of [back, forward])
        list.splice(0, list.length, ...list.filter((place) => !isGone(place)));
    },
  };
}
