import { useSyncExternalStore } from "react";

/**
 * Listen on an agent's reply (ADR 0273): one reading plays at a time in the whole app, and a second Listen stops the
 * first. The audio streams from the server as it speaks.
 */

let playing: string | null = null;
let cancel: (() => void) | null = null;
const listeners = new Set<() => void>();
const say = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function stopSample(key: string) {
  if (playing === key) stopListening();
}

/** Stops what is being read, if anything. */
export function stopListening() {
  cancel?.();
}

/** Reads message `id` from `url`; `onError` when it didn't load or play. */
export function listen(id: string, url: string, onError: () => void, onEnd?: () => void) {
  stopListening();
  const now = new Audio(url);
  playing = id;
  const end = (failed = false) => {
    if (cancel !== stop) return;
    cancel = null;
    playing = null;
    if (failed) onError();
    else onEnd?.();
    say();
  };
  const stop = () => {
    if (cancel !== stop) return;
    end();
    now.pause();
    now.removeAttribute("src");
  };
  cancel = stop;
  now.addEventListener("ended", () => end());
  now.addEventListener("error", () => end(true));
  now.play().catch(() => end(true));
  say();
  // Closing a spoken turn must not interrupt a later, manually selected message.
  return stop;
}

/** The message being read now, or null. */
export const useListening = () =>
  useSyncExternalStore(
    subscribe,
    () => playing,
    () => null,
  );
