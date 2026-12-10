import { useEffect, useSyncExternalStore } from "react";

/*
 * How long the screen has been waiting on a load: every stand-in (a skeleton list, a chat's or a page's bones) counts
 * itself here while it shows, so one line for the whole app can say it is still loading once a wait lasts (the web's
 * `useWaitingSince` in the kit, the same rule).
 */
let shown = 0;
let since: number | null = null;
let lastGoneAt = 0;
let lastSince: number | null = null;
const listeners = new Set<() => void>();
/** A stand-in that takes over from one gone this recently continues the same wait. */
const TAKE_OVER_MS = 300;

const tell = () => {
  for (const l of listeners) l();
};

/** Counts this stand-in as a wait while it is mounted. */
export function useWaitingBone() {
  useEffect(() => {
    shown += 1;
    if (since === null) {
      since = Date.now() - lastGoneAt < TAKE_OVER_MS && lastSince !== null ? lastSince : Date.now();
      lastSince = since;
      tell();
    }
    return () => {
      shown -= 1;
      lastGoneAt = Date.now();
      if (shown <= 0) {
        shown = 0;
        since = null;
        tell();
      }
    };
  }, []);
}

/** Since when some stand-in has been on screen without a break, or null while nothing loads. */
export function useWaitingSince() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => since,
    () => null,
  );
}
