/**
 * The moments an Orbi shows on its face (ADR 0280 addendum of 2026-12-07), from what already happens in the app:
 * happy when a person approves what it asked, a celebration when a task of its ends, sad when one fails. The rule is
 * shared; each app plays the face (web: `playAgentMood`, phone: `playOrbiMood`).
 */

export type OrbiMood = "approved" | "done" | "failed";

/**
 * A run that worked at least this long before it ended is a task: its end is celebrated. A quick reply ends in the
 * glad look every face already makes after work, never a party for each sentence.
 */
export const TASK_SECONDS = 20;
/** Runs remembered at once (their start): an older one past this is forgotten, never celebrated. */
const KEPT = 400;

/** The part of an `agent.run` event the rule reads. */
export interface RunMoodEvent {
  type: string;
  runId?: string | null;
  agentId?: string | null;
  status?: string;
  background?: boolean;
}

export interface OrbiMoods {
  /** Reads a realtime event; plays a face when a run ends. */
  onEvent(event: RunMoodEvent): void;
  /** A person approved what this agent asked (`approvalId`: one face for one approval, however often it is heard). */
  approved(agentId: string | null | undefined, approvalId?: string): void;
}

export function createOrbiMoods(
  play: (agentId: string, mood: OrbiMood) => void,
  now: () => number = () => Date.now(),
): OrbiMoods {
  const started = new Map<string, number>();
  const approvals = new Set<string>();
  const safePlay = (agentId: string, mood: OrbiMood) => {
    try {
      play(agentId, mood);
    } catch {
      // A face never breaks what played it.
    }
  };
  return {
    onEvent(event) {
      if (event.type !== "agent.run" || !event.runId || !event.agentId) return;
      // Routines work in their own room, out of sight: no face for them.
      if (event.background) return;
      if (event.status === "running") {
        if (!started.has(event.runId)) {
          started.set(event.runId, now());
          if (started.size > KEPT) {
            const oldest = started.keys().next().value;
            if (oldest !== undefined) started.delete(oldest);
          }
        }
        return;
      }
      if (event.status !== "done" && event.status !== "failed") return;
      const since = started.get(event.runId);
      started.delete(event.runId);
      if (event.status === "failed") {
        safePlay(event.agentId, "failed");
        return;
      }
      if (since !== undefined && now() - since >= TASK_SECONDS * 1000) safePlay(event.agentId, "done");
    },
    approved(agentId, approvalId) {
      if (!agentId) return;
      if (approvalId) {
        if (approvals.has(approvalId)) return;
        approvals.add(approvalId);
        if (approvals.size > KEPT) {
          const oldest = approvals.values().next().value;
          if (oldest !== undefined) approvals.delete(oldest);
        }
      }
      safePlay(agentId, "approved");
    },
  };
}
