import { useSyncExternalStore } from "react";
import { STORAGE_KEYS, storage } from "./storage";

/**
 * The workspace's new look (ADR 0311): a choice of this device, off until the person turns it on in their account
 * menu or in Your account. On, a team's workspace shows its areas as a labelled column beside the conversations,
 * Kepler pinned on top of them, the inbox, help and settings in the top bar and Kepler's brief on Home. Every way in of
 * the current look stays reachable, and turning it off brings that look back as it was.
 */
const CHANGE_EVENT = "orbit:shell-look";

const read = () => storage.get(STORAGE_KEYS.shellLook) === "v2";
let on = read();

function apply() {
  if (typeof document === "undefined") return;
  if (on) document.documentElement.dataset.shell = "v2";
  else delete document.documentElement.dataset.shell;
}

export const newShellLook = () => on;
export const onShellLookChange = (cb: () => void) => {
  window.addEventListener(CHANGE_EVENT, cb);
  return () => window.removeEventListener(CHANGE_EVENT, cb);
};

export function setNewShellLook(next: boolean) {
  on = next;
  if (next) storage.set(STORAGE_KEYS.shellLook, "v2");
  else storage.remove(STORAGE_KEYS.shellLook);
  apply();
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export const useNewShellLook = () => useSyncExternalStore(onShellLookChange, newShellLook, () => false);

/** Once at start: the page carries the saved choice before it first draws. */
export function installShellLook() {
  apply();
}
