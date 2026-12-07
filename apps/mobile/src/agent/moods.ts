import { createOrbiMoods, type OrbiMood } from "@cyryx-orbit/client/lib/orbi-moods";
import type { Expression } from "@cyryx-orbit/ui/agent/engine";
import { useSyncExternalStore } from "react";

/**
 * The Orbis' moments on the phone (ADR 0280 addendum of 2026-12-07): every face of the agent holds the moment's
 * faces in turn, as the web's `reactionPose` does (happy then hearts for an approval or a task done, a sad look for a
 * task failed), then goes back to its own life. Faces only, no hop: what moves stays the face's own loop.
 */
const STEPS: Record<OrbiMood, { face: Expression; ms: number }[]> = {
  approved: [
    { face: "happy", ms: 650 },
    { face: "heart", ms: 950 },
  ],
  done: [
    { face: "happy", ms: 900 },
    { face: "heart", ms: 800 },
    { face: "happy", ms: 700 },
  ],
  failed: [
    { face: "surprised", ms: 450 },
    { face: "sad", ms: 1150 },
  ],
};

const faces = new Map<string, Expression>();
const timers = new Map<string, ReturnType<typeof setTimeout>[]>();
const listeners = new Set<() => void>();
const tell = () => {
  for (const cb of listeners) cb();
};

/** Every face of this agent plays the moment. */
export function playOrbiMood(agentId: string, mood: OrbiMood) {
  for (const timer of timers.get(agentId) ?? []) clearTimeout(timer);
  const steps = STEPS[mood];
  const set: ReturnType<typeof setTimeout>[] = [];
  let at = 0;
  for (const step of steps) {
    set.push(
      setTimeout(() => {
        faces.set(agentId, step.face);
        tell();
      }, at),
    );
    at += step.ms;
  }
  set.push(
    setTimeout(() => {
      faces.delete(agentId);
      timers.delete(agentId);
      tell();
    }, at),
  );
  timers.set(agentId, set);
}

/** The face this agent holds for a moment now, if any. */
export const orbiMoodFace = (agentId: string | undefined) => (agentId ? faces.get(agentId) : undefined);

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
};

export function useOrbiMoodFace(agentId: string | undefined): Expression | undefined {
  const read = () => orbiMoodFace(agentId);
  return useSyncExternalStore(subscribe, read, read);
}

/** The shared rule (runs ending, approvals) playing on the phone's faces. */
export const orbiMoods = createOrbiMoods(playOrbiMood);
