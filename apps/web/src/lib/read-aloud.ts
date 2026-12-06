import { useSyncExternalStore } from "react";

/**
 * Listen on an agent's reply (ADR 0273): one reading plays at a time in the whole app, and a second Listen stops the
 * first. The audio streams from the server as it speaks.
 */

let audio: HTMLAudioElement | null = null;
let playing: string | null = null;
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

/** Stops what is being read, if anything. */
export function stopListening() {
  if (!audio) return;
  audio.pause();
  audio.removeAttribute("src");
  audio = null;
  playing = null;
  say();
}

/** Reads message `id` from `url`; `onError` when it didn't load or play. */
export function listen(id: string, url: string, onError: () => void) {
  stopListening();
  const now = new Audio(url);
  audio = now;
  playing = id;
  const end = () => {
    if (audio !== now) return;
    audio = null;
    playing = null;
    say();
  };
  now.addEventListener("ended", end);
  now.addEventListener("error", () => {
    if (audio !== now) return;
    end();
    onError();
  });
  now.play().catch(() => {
    if (audio !== now) return;
    end();
    onError();
  });
  say();
}

/** The message being read now, or null. */
export const useListening = () =>
  useSyncExternalStore(
    subscribe,
    () => playing,
    () => null,
  );
