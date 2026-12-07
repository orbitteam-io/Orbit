import { createOrbiMoods } from "@cyryx-orbit/client/lib/orbi-moods";
import { playAgentMood } from "@cyryx-orbit/ui";

/** The Orbis' moments on the web (ADR 0280 addendum of 2026-12-07): every face of the agent plays them. */
export const orbiMoods = createOrbiMoods((agentId, mood) => playAgentMood(agentId, mood));

/** A realtime approval event: the agent is glad when a person approved what it asked. */
export function moodOfApproval(event: { type: string; approval?: { id: string; agentId: string; status: string } }) {
  if (event.type === "approval.decided" && event.approval?.status === "approved")
    orbiMoods.approved(event.approval.agentId, event.approval.id);
}
