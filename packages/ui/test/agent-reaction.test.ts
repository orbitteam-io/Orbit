import { describe, expect, test } from "bun:test";
import {
  agentMoodKey,
  agentReactionOf,
  playAgentMood,
  playAgentReaction,
  REACTION_LENGTH,
  REACTION_SECONDS,
  reactionPose,
} from "../src/agent/live";

describe("the agent's face when a person reacts", () => {
  test("👍: happy, then hearts, with a small hop at the start", () => {
    const start = reactionPose("up", 0.15, false);
    expect(start.pose.expression).toBe("happy");
    expect(start.hop).toBeGreaterThan(0);
    const later = reactionPose("up", 1, false);
    expect(later.pose.expression).toBe("heart");
    expect(later.hop).toBe(0);
  });

  test("👎: surprised, then sad for a moment, then a thoughtful look up and aside", () => {
    expect(reactionPose("down", 0.2, false).pose.expression).toBe("surprised");
    expect(reactionPose("down", 0.75, false).pose.expression).toBe("sad");
    const thinking = reactionPose("down", 1, false).pose;
    expect(thinking.expression).toBeUndefined();
    expect(thinking.look?.[0]).toBeLessThan(0);
    expect(thinking.look?.[1]).toBeLessThan(0);
  });

  test("reduced motion: only the expression changes (no hop, no turn)", () => {
    for (const [kind, e] of [
      ["up", 0.15],
      ["up", 1],
      ["down", 0.2],
      ["down", 1],
    ] as const) {
      const face = reactionPose(kind, e, true);
      expect(face.hop).toBe(0);
      expect(face.pose.turn).toEqual([0, 0]);
      expect(face.pose.squash ?? 0).toBe(0);
    }
    expect(reactionPose("up", 1, true).pose.expression).toBe("heart");
  });

  test("playAgentReaction: the face plays for its key for about 1.6 s", () => {
    expect(REACTION_SECONDS).toBeCloseTo(1.6);
    playAgentReaction("msg-1", "down");
    expect(agentReactionOf("msg-1")?.kind).toBe("down");
    expect(agentReactionOf("msg-2")).toBeNull();
    expect(agentReactionOf(undefined)).toBeNull();
  });

  test("an agent's moments: an approval is glad, a task done a celebration, a task failed sad", () => {
    expect(reactionPose("approved", 0.2, false).pose.expression).toBe("happy");
    expect(reactionPose("approved", 0.2, false).hop).toBeGreaterThan(0);
    expect(reactionPose("done", 0.3, false).pose.expression).toBe("happy");
    expect(reactionPose("done", 1.2, false).pose.expression).toBe("heart");
    // The celebration jumps higher than a thumb's hop.
    const peak = (kind: "up" | "done") =>
      Math.max(...Array.from({ length: 60 }, (_, i) => reactionPose(kind, i / 40, false).hop));
    expect(peak("done")).toBeGreaterThan(peak("up"));
    expect(reactionPose("failed", 0.2, false).pose.expression).toBe("surprised");
    expect(reactionPose("failed", 1, false).pose.expression).toBe("sad");
    expect(reactionPose("failed", 1, false).hop).toBe(0);
    for (const kind of ["approved", "done", "failed"] as const)
      for (const e of [0.1, 0.8, 1.4, 2])
        expect(reactionPose(kind, e, true)).toMatchObject({ hop: 0, pose: { turn: [0, 0] } });
    expect(REACTION_LENGTH.done).toBeGreaterThan(REACTION_SECONDS);
  });

  test("playAgentMood plays on the agent's own key, apart from any message's", () => {
    playAgentMood("ag-1", "done");
    expect(agentReactionOf(agentMoodKey("ag-1"))?.kind).toBe("done");
    expect(agentReactionOf("ag-1")).toBeNull();
  });
});
