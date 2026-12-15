import type { AgentColorName, EyeStyle } from "@cyryx-orbit/ui/agent/engine";

/** What the engine needs to draw an agent. */
export interface AgentLookInput {
  name?: string;
  color: AgentColorName;
  eyes: EyeStyle;
  /** An accessory name from the engine (`halo`, `dish`, …); "none" or unknown draws nothing. */
  accessory?: string;
  /** Its world (`AGENT_WORLDS`); without one it draws its color's. */
  world?: string;
  /** The painted Orbi it wears; without one its world picks the body. */
  orbi?: string;
  /** Its unique painted portrait (1..793); absent uses the Orbi shape's shared painting. */
  portrait?: number;
  /** The right hand, Kepler: the one agent that wears Kepler's painting (ADR 0280). */
  navigator?: boolean;
  /** Optional: keeps this agent's idle life out of step with the others. */
  id?: string;
}

/**
 * Agents' looks by id, for places that only know an id (a toast with `agentId`). Screens that load the
 * agents call `rememberAgentLooks`; nothing else is stored.
 */
const looks = new Map<string, AgentLookInput>();

export function rememberAgentLooks(list: Iterable<{ id: string } & AgentLookInput>): void {
  for (const a of list)
    looks.set(a.id, {
      name: a.name,
      color: a.color,
      eyes: a.eyes,
      accessory: a.accessory,
      world: a.world,
      orbi: a.orbi,
      portrait: a.portrait,
      navigator: a.navigator,
      id: a.id,
    });
}

export const lookOf = (id: string): AgentLookInput | undefined => looks.get(id);
