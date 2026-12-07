import { useSyncExternalStore } from "react";
import { STORAGE_KEYS, storage } from "./storage";

/**
 * Focus mode (ADR 0280 addendum of 2026-12-07): a choice of this device that the person turns on in their settings,
 * never on by itself. In a conversation the rest of the workspace steps back: the sidebar, the top band and the card of
 * what waits dim until the pointer or the keyboard comes to them. Nothing is hidden or moved: every way in stays where
 * it was, only quieter.
 */
const CHANGE_EVENT = "orbit:focus-mode";

const read = () => storage.get(STORAGE_KEYS.focusMode) === "on";
let on = read();

function apply() {
  if (typeof document === "undefined") return;
  if (on) document.documentElement.dataset.focus = "on";
  else delete document.documentElement.dataset.focus;
}

export const focusMode = () => on;
export const onFocusModeChange = (cb: () => void) => {
  window.addEventListener(CHANGE_EVENT, cb);
  return () => window.removeEventListener(CHANGE_EVENT, cb);
};

export function setFocusMode(next: boolean) {
  on = next;
  if (next) storage.set(STORAGE_KEYS.focusMode, "on");
  else storage.remove(STORAGE_KEYS.focusMode);
  apply();
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export const useFocusMode = () => useSyncExternalStore(onFocusModeChange, focusMode, () => false);

/** Once at start: the page carries the saved choice before it first draws. */
export function installFocusMode() {
  apply();
}
