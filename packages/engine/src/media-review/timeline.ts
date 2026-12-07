/** A stretch's length when cut for transcription, moved to a pause's middle within `SNAP_SECONDS` so no word is split. */
const STRETCH_SECONDS = 20;
const SNAP_SECONDS = 6;

/** `n` moments across `from` to `to`, each in the middle of an even share. */
export const frameTimes = (from: number, to: number, n: number) =>
  Array.from({ length: n }, (_, i) => from + ((i + 0.5) * (to - from)) / n);

/** The pause whose middle is nearest `mark`, within `SNAP_SECONDS` and past `after` by more than a second. */
function nearestPause(mark: number, after: number, silences: [number, number][]) {
  let best = mark;
  let distance = SNAP_SECONDS;
  for (const [start, end] of silences) {
    const middle = (start + end) / 2;
    const off = Math.abs(middle - mark);
    if (middle > after + 1 && off <= distance) {
      best = middle;
      distance = off;
    }
  }
  return best;
}

/** `from` to `to` in stretches of about `STRETCH_SECONDS`, each cut at the nearby pause's middle when there is one. */
export function speechStretches(from: number, to: number, silences: [number, number][]): [number, number][] {
  const stretches: [number, number][] = [];
  let at = from;
  while (to - at > STRETCH_SECONDS + SNAP_SECONDS) {
    const cut = nearestPause(at + STRETCH_SECONDS, at, silences);
    stretches.push([at, cut]);
    at = cut;
  }
  stretches.push([at, to]);
  return stretches;
}

/** A stretch that is pause from end to end. It is never sent: speech models invent words for silence. */
export const isSilent = ([a, b]: [number, number], silences: [number, number][]) =>
  silences.some(([start, end]) => start <= a + 0.5 && end >= b - 0.5);
