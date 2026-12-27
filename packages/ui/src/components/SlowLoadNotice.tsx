import { useEffect, useState } from "react";
import { PixelSpinner } from "./PixelSpinner";
import { useWaitingSince } from "./Skeleton";

/** A wait this long gets a line that says it is still loading. */
export const SLOW_LOAD_MS = 4000;
/** A wait this long is past slow: the line says so and offers to try again. */
export const STUCK_LOAD_MS = 12000;

/** Which line a wait shows, by how long it has lasted (pure; tests pass the times). */
export const slowLoadStage = (since: number | null, now: number): "none" | "slow" | "stuck" =>
  since === null ? "none" : now - since >= STUCK_LOAD_MS ? "stuck" : now - since >= SLOW_LOAD_MS ? "slow" : "none";

/**
 * Every waiting screen explains itself: while skeletons stay on screen past `SLOW_LOAD_MS`, one small glass line at the
 * bottom says it is still loading, and past `STUCK_LOAD_MS` that it is taking longer than usual, with Try again. One for
 * the whole app, never one per list, and gone the moment the last skeleton is. Its spinner stands still under reduced
 * motion, and so does its entrance.
 */
export function SlowLoadNotice({
  slow,
  stuck,
  retryLabel,
  onRetry,
}: {
  /** "Still loading…" */
  slow: string;
  /** "This is taking longer than usual…" */
  stuck: string;
  retryLabel: string;
  onRetry: () => void;
}) {
  const since = useWaitingSince();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (since === null) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [since]);
  const stage = slowLoadStage(since, now);
  if (stage === "none") return null;
  return (
    <div className="ac-slowload" role="status" aria-live="polite" data-stage={stage}>
      <span className="ac-iconline ac-slowload__text">
        <PixelSpinner size={16} />
        <span>{stage === "stuck" ? stuck : slow}</span>
      </span>
      {stage === "stuck" && (
        <button type="button" className="ac-btn ac-btn--ghost ac-btn--sm" onClick={onRetry}>
          {retryLabel}
        </button>
      )}
    </div>
  );
}
