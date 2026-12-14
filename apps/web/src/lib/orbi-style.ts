import { DEFAULT_ORBI_STYLE, setOrbiStyle } from "@cyryx-orbit/ui/agent/painted";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { STORAGE_KEYS, storage } from "./storage";

export const ORBI_STYLES = ["dots", "space"] as const;
export type OrbiStylePreference = (typeof ORBI_STYLES)[number];

const CHANGE_EVENT = "orbit:orbi-style";
const keyOf = (userId: string) => `${STORAGE_KEYS.orbiStyle}.${userId}`;
const read = (userId: string): OrbiStylePreference =>
  userId && storage.get(keyOf(userId)) === "space" ? "space" : DEFAULT_ORBI_STYLE;
const listen = (notify: () => void) => {
  window.addEventListener(CHANGE_EVENT, notify);
  window.addEventListener("storage", notify);
  return () => {
    window.removeEventListener(CHANGE_EVENT, notify);
    window.removeEventListener("storage", notify);
  };
};

/** This person's avatar finish on this device. The shared renderer redraws every visible Orbi when it changes. */
export function useOrbiStylePreference(userId: string) {
  const get = useCallback(() => read(userId), [userId]);
  const style = useSyncExternalStore(listen, get, () => DEFAULT_ORBI_STYLE);

  useEffect(() => setOrbiStyle(style), [style]);

  const setStyle = useCallback(
    (next: string) => {
      if (!userId) return;
      const value: OrbiStylePreference = next === "space" ? "space" : "dots";
      if (value === DEFAULT_ORBI_STYLE) storage.remove(keyOf(userId));
      else storage.set(keyOf(userId), value);
      setOrbiStyle(value);
      window.dispatchEvent(new Event(CHANGE_EVENT));
    },
    [userId],
  );

  return { style, setStyle };
}
