/** Types for portrait.js (plain JavaScript so plain HTML pages can import it as is). */
import type { AccessoryName, AgentColorName, Ctx2D, EyeStyle } from "../agent/engine.js";

/** The engines an agent thinks and works with: Claude Code, Codex, or the agent itself (through the API). */
export type BrainPortraitKind = "claude_code" | "codex" | "agent";
/** `off`: not installed, not logged in, or the computer is offline. */
export type BrainPortraitState = "idle" | "working" | "off";

/** The agent's own look, for the small agent beside the tool (or thinking alone). */
export interface BrainAgentLook {
  color?: AgentColorName | string;
  eyes?: EyeStyle | string;
  accessory?: AccessoryName | "none" | string;
}

/** The 2D context subset the portraits draw with (the agents' engine's `Ctx2D`; `clearRect` where the context has it). */
export type BrainCtx = Ctx2D & { clearRect?: CanvasRenderingContext2D["clearRect"] };

export const BRAIN_GRID: 48;
export const BRAIN_KINDS: BrainPortraitKind[];
export const BRAIN_STATES: BrainPortraitState[];

export function drawBrain(
  ctx: BrainCtx,
  kind: BrainPortraitKind,
  state: BrainPortraitState,
  options?: { dark?: boolean; t?: number; agentLook?: BrainAgentLook },
): void;

/** Hands in the painter of agents (`drawOrbi` from agent/painted, ADR 0280); without one the engine's planet is drawn. */
export function setPortraitOrbi(fn: typeof import("../agent/painted").drawOrbi): void;
