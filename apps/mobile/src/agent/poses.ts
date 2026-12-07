import { type Expression, idlePose, type Pose, sleepPose } from "@cyryx-orbit/ui/agent/engine";
import { type OrbiWay, restPose } from "@cyryx-orbit/ui/agent/painted";

/**
 * How an agent looks in each state: pure, so tests can check it.
 * - idle: glances round, blinks (sometimes twice), breathes, now and then a mild face (happy, a wink, curious, content);
 * - run: working, the eyes are short dashes (words arriving) with a typing nod;
 * - think: ponders up and aside, and every few seconds settles into a focused squint on the work;
 * - rest: eyes closed, breathing slowly;
 * - sleep: rest with a pixel zz over its head (paused until its plan or budget is back).
 */
export type AgentMode = "idle" | "run" | "think" | "rest" | "sleep";

const IDLE_EXPRESSIONS: Expression[] = ["happy", "wink", "curious", "closed"];

/** `way`: the painted Orbi's own ways at rest (ADR 0280), as on the web. */
export function poseFor(mode: AgentMode, t: number, seed: number, reduced = false, way?: OrbiWay): Pose {
  if (mode === "run")
    return {
      ...idlePose(t, seed, { active: true, expressions: [] }),
      writing: true,
      squash: reduced ? 0 : Math.sin(t * 9 + seed) * 0.18,
    };
  if (mode === "think") {
    const p = idlePose(t, seed, { every: 99, expressions: [] });
    // A cycle of 9 s: pondering up and aside, then focused on the work for a while (the web's long-work face).
    if (!reduced && (t + seed * 3) % 9 > 5.5) return { ...p, expression: "focus", blink: false, turn: [0, 0.12] };
    const g = Math.sin(t * 0.6 + seed);
    return { ...p, turn: [g * 0.45, -0.3], look: [g * 0.12, -0.14] };
  }
  if (mode === "rest" || mode === "sleep") return sleepPose(reduced ? undefined : t, seed);
  if (way && !reduced) return restPose(t, seed, way);
  return idlePose(t, seed, { every: 14, expressions: IDLE_EXPRESSIONS });
}

/** A stable seed per agent (keeps several agents out of step), from any string such as its id. */
export function seedOf(key: string): number {
  let s = 0;
  for (let i = 0; i < key.length; i++) s = (s + key.charCodeAt(i) * (i + 1)) % 997;
  return (s % 7) + (s % 100) / 100;
}

/** The still frame used with reduced motion and in long lists (drawn at t = 2). */
export const STILL_T = 2;

/**
 * Where the body sits in an avatar box of `size`: smaller with an accessory
 * so a hat fits (at every size: the agent is always itself), bottom-aligned;
 * fewer dither cells at small sizes.
 */
export function agentLayout(size: number, hasAccessory: boolean) {
  const withAccessory = hasAccessory;
  const inner = size * (withAccessory ? 0.74 : 0.86);
  return {
    x: (size - inner) / 2,
    y: size - inner,
    inner,
    withAccessory,
    cells: size <= 18 ? 9 : size <= 32 ? 12 : undefined,
  };
}

/**
 * Inside a framed tile (the web's `drawFramed`): the agent stands centered,
 * feet near the bottom edge, smaller with an accessory so it has room above (at every size).
 */
export function framedLayout(size: number, hasAccessory: boolean) {
  const withAccessory = hasAccessory;
  const inner = size * (withAccessory ? 0.6 : 0.66);
  return {
    x: (size - inner) / 2,
    y: size - inner - size * (withAccessory ? 0.1 : 0.14),
    inner,
    withAccessory,
    cells: size <= 32 ? 12 : undefined,
  };
}

/** Framed by default, like the web: not the tiny receipt faces nor the big hero, which stand on their own. */
export const framedByDefault = (size: number) => size >= 20 && size < 64;
