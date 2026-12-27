// Going to where a name was defined, and back again: the places in between, in this schematic and others.

export interface Place<Entry> {
  /** The schematic, or none for a text that is not in the library. */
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

  function keep(left: Place<Entry>, now: Place<Entry>, list: Array<Place<Entry>>) {
    // A text that is not in the library is gone once something else is opened.
    if (left.entry || !now.entry) list.push(left);
  }

  async function step(from: Array<Place<Entry>>, onto: Array<Place<Entry>>) {
    const place = from.at(-1);
    if (!place) return;
    const now = here();
    if (!(await show(place))) return;
    from.pop();
    keep(now, place, onto);
  }

  return {
    async go(place: Place<Entry>) {
      const now = here();
      if (!(await show(place))) return;
      keep(now, place, back);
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
