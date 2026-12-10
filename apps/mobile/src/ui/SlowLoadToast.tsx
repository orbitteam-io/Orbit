import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useToast } from "./Toast";
import { useWaitingSince } from "./waiting";

/** A wait this long gets a line that says it is still loading (the web's `SLOW_LOAD_MS`). */
const SLOW_LOAD_MS = 4000;
/** A wait this long is past slow: the line says so, with Try again (the web's `STUCK_LOAD_MS`). */
const STUCK_LOAD_MS = 12000;

/**
 * Every waiting screen explains itself: while stand-ins stay on screen past a few seconds, the app's toast says it is
 * still loading, and once the wait is well past normal, that it is taking longer than usual, with Try again, which asks
 * again for every read on screen that has nothing yet. Once per wait, never per list. Place it once, inside the toast.
 */
export function SlowLoadToast() {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const since = useWaitingSince();
  useEffect(() => {
    if (since === null) return;
    const left = (ms: number) => Math.max(0, since + ms - Date.now());
    const slow = setTimeout(() => toast({ title: t("common.slowLoad"), icon: "wait" }), left(SLOW_LOAD_MS));
    const stuck = setTimeout(
      () =>
        toast({
          title: t("common.stuckLoad"),
          icon: "wait",
          action: {
            label: t("mobile.common.retry"),
            onPress: () => void qc.refetchQueries({ type: "active", predicate: (q) => q.state.data === undefined }),
          },
        }),
      left(STUCK_LOAD_MS),
    );
    return () => {
      clearTimeout(slow);
      clearTimeout(stuck);
    };
  }, [since, toast, t, qc]);
  return null;
}
