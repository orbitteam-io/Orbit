import { DEFAULT_ORBI_STYLE, type OrbiStyle, setOrbiStyle } from "@cyryx-orbit/ui/agent/painted";
import { useCallback, useEffect, useState } from "react";
import { readValueSync, STORED, writeValueSync } from "./storage";

export const orbiStyleName = (userId: string) => `${STORED.orbiStyle}.${userId}`;
export const orbiStyleOf = (value: string | null): OrbiStyle => (value === "space" ? "space" : DEFAULT_ORBI_STYLE);
const readOrbiStylePreference = (userId: string | null | undefined): OrbiStyle =>
  userId ? orbiStyleOf(readValueSync(orbiStyleName(userId))) : DEFAULT_ORBI_STYLE;

/** Reads and applies one person's local choice. With nobody signed in, it restores the Dots default. */
export function applyOrbiStylePreference(userId: string | null | undefined): OrbiStyle {
  const style = readOrbiStylePreference(userId);
  setOrbiStyle(style);
  return style;
}

/** The signed-in person's Orbi finish on this phone. It never writes a choice without a user id. */
export function useOrbiStylePreference(userId: string) {
  const [current, setCurrent] = useState(() => ({ userId, style: readOrbiStylePreference(userId) }));
  const style = current.userId === userId ? current.style : readOrbiStylePreference(userId);

  useEffect(() => {
    if (current.userId !== userId) setCurrent({ userId, style });
    setOrbiStyle(style);
  }, [current.userId, style, userId]);

  const choose = useCallback(
    (next: OrbiStyle) => {
      if (!userId) return;
      writeValueSync(orbiStyleName(userId), next);
      setOrbiStyle(next);
      setCurrent({ userId, style: next });
    },
    [userId],
  );

  return { style, setStyle: choose };
}
