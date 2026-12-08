import { expect, test } from "bun:test";
import { agentMotion } from "../src/agent/live";

const on = (over: Partial<Parameters<typeof agentMotion>[1]> = {}) => ({
  sight: "present" as const,
  reduced: false,
  reacting: false,
  gazing: false,
  hovered: false,
  ...over,
});

test("present: an agent at work or waiting moves at the full rate; one at rest or asleep stays alive at rest's", () => {
  expect(agentMotion("thinking", on())).toBe("full");
  expect(agentMotion("writing", on())).toBe("full");
  expect(agentMotion("waiting", on())).toBe("full");
  expect(agentMotion("idle", on())).toBe("rest");
  expect(agentMotion("sleeping", on())).toBe("rest");
});

test("a face playing, the gaze or the pointer moves an agent at rest at the full rate", () => {
  expect(agentMotion("idle", on({ reacting: true }))).toBe("full");
  expect(agentMotion("idle", on({ gazing: true }))).toBe("full");
  expect(agentMotion("idle", on({ hovered: true }))).toBe("full");
  expect(agentMotion("sleeping", on({ hovered: true }))).toBe("full");
});

test("idle: an agent at work moves at the full rate, every other one stays alive at rest's, never frozen", () => {
  expect(agentMotion("thinking", on({ sight: "idle" }))).toBe("full");
  expect(agentMotion("writing", on({ sight: "idle" }))).toBe("full");
  expect(agentMotion("waiting", on({ sight: "idle" }))).toBe("rest");
  expect(agentMotion("idle", on({ sight: "idle", hovered: true, reacting: true }))).toBe("rest");
  expect(agentMotion("sleeping", on({ sight: "idle" }))).toBe("rest");
});

test("nobody looking, or reduced motion: nothing moves", () => {
  for (const sight of ["away", "hidden"] as const)
    for (const state of ["thinking", "writing", "waiting", "idle"] as const)
      expect(agentMotion(state, on({ sight, hovered: true, reacting: true }))).toBe("still");
  expect(agentMotion("writing", on({ reduced: true }))).toBe("still");
});

test("the face follows the moment: startled by a new request, curious, pondering, focused on long work", async () => {
  const { contextPose } = await import("../src/agent/live");
  const m = { state: "thinking" as const, from: "idle" as const, at: 0 };
  expect(contextPose(m, 0.2, 10, 1, false).expression).toBe("surprised");
  expect(contextPose(m, 1, 10, 1, false).expression).toBe("curious");
  expect(contextPose(m, 4, 10, 1, false).expression).toBeUndefined();
  const faces = new Set([20, 21, 22, 23, 24, 25].map((t) => contextPose(m, 12, t, 1, false).expression));
  expect(faces.has("focus")).toBe(true);
  expect(contextPose({ state: "writing", from: "thinking", at: 0 }, 0.3, 10, 1, false).expression).toBe("happy");
  expect(contextPose({ state: "writing", from: "thinking", at: 0 }, 2, 10, 1, false).writing).toBe(true);
  // Reduced motion: one quiet pose, no face.
  expect(contextPose(m, 0.2, 10, 1, true).expression).toBeUndefined();
});
