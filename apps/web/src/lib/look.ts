import { BLANK_LOOK } from "@cyryx-orbit/client/lib/new-agent";
import { isRightHand } from "@cyryx-orbit/client/lib/right-hand";
import { type AgentAppearance, accessoryTop, type FullLook, normalizeAppearance } from "@cyryx-orbit/ui";
import type { CSSProperties } from "react";

/**
 * An agent's look for `<Avatar appearance>` (unknown values fall back to the default). The right hand's is marked as the
 * navigator's, so it alone wears Kepler's painting (ADR 0280).
 */
export const lookOf = (
  agent: { workspacePortrait?: number; appearance?: unknown; builtin?: string | null } | undefined | null,
): AgentAppearance | undefined => {
  const navigator = isRightHand(agent as Parameters<typeof isRightHand>[0]);
  if (!navigator && agent?.workspacePortrait)
    return { ...normalizeAppearance(agent.appearance), portrait: agent.workspacePortrait };
  if (!agent?.appearance) return navigator ? { navigator } : undefined;
  const look = normalizeAppearance(agent.appearance);
  return navigator ? { ...look, navigator } : look;
};

/**
 * Every part of a look, the blank one's where it has none (the editors need them all). A look with no world keeps none,
 * so its planet still follows its color until a world is picked.
 */
export const fullLook = (a: AgentAppearance | undefined): FullLook => ({
  color: a?.color ?? BLANK_LOOK.color,
  eyes: a?.eyes ?? BLANK_LOOK.eyes,
  accessory: a?.accessory ?? BLANK_LOOK.accessory,
  ...(a?.world ? { world: a.world } : {}),
  ...(a?.portrait ? { portrait: a.portrait } : {}),
  ...(a?.orbi ? { orbi: a.orbi } : {}),
  // Kepler's editor keeps it Kepler (ADR 0280); never saved (`normalizeAppearance` drops it).
  ...(a?.navigator ? { navigator: true } : {}),
});

/**
 * The room an agent's accessory takes over its face (a halo, a beacon), as `--reach` in the face's heights, for the
 * face's box: what sits over the face (a bubble it says) starts above that room, so the accessory is never under it.
 */
export const reachOf = (look: AgentAppearance | undefined): CSSProperties =>
  ({ "--reach": accessoryTop(look?.accessory) }) as CSSProperties;
