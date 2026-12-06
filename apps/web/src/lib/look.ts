import { BLANK_LOOK } from "@cyryx-orbit/client/lib/new-agent";
import { type AgentAppearance, accessoryTop, type FullLook, normalizeAppearance } from "@cyryx-orbit/ui";
import type { CSSProperties } from "react";

/** An agent's look for `<Avatar appearance>` (unknown values fall back to the default). */
export const lookOf = (agent: { appearance?: unknown } | undefined | null): AgentAppearance | undefined =>
  agent?.appearance ? normalizeAppearance(agent.appearance) : undefined;

/**
 * Every part of a look, the blank one's where it has none (the editors need them all). A look with no world keeps none,
 * so its planet still follows its color until a world is picked.
 */
export const fullLook = (a: AgentAppearance | undefined): FullLook => ({
  color: a?.color ?? BLANK_LOOK.color,
  eyes: a?.eyes ?? BLANK_LOOK.eyes,
  accessory: a?.accessory ?? BLANK_LOOK.accessory,
  ...(a?.world ? { world: a.world } : {}),
});

/**
 * The room an agent's accessory takes over its face (a halo, a beacon), as `--reach` in the face's heights, for the
 * face's box: what sits over the face (a bubble it says) starts above that room, so the accessory is never under it.
 */
export const reachOf = (look: AgentAppearance | undefined): CSSProperties =>
  ({ "--reach": accessoryTop(look?.accessory) }) as CSSProperties;
