/** An agent's look, the allow-list the server keeps too: plain values every platform and `@cyryx-orbit/client` share. */

/** The agent symbol's preset colors (sky is the default identity); a custom "#rrggbb" is allowed too. */
export const AGENT_COLORS = ["sky", "indigo", "violet", "rose", "amber", "green", "teal", "graphite"] as const;
export type AgentColor = (typeof AGENT_COLORS)[number] | `#${string}`;

/** Mirrors `isHexColor` in packages/ui/src/agent/engine.js, which imports nothing so plain pages can load it. */
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

export const AGENT_EYES = ["round", "dots", "wide", "happy", "sleepy"] as const;
export type AgentEyes = (typeof AGENT_EYES)[number];

/** Accessories drawn by the agent engine (`ACCESSORIES` in `@cyryx-orbit/ui`'s agent engine; same list, "none" first). */
export const AGENT_ACCESSORIES = [
  "none",
  "halo",
  "dish",
  "moon",
  "sparkle",
  "corona",
  "beacon",
  "armilla",
  "aurora",
  "comet",
  "rocket",
  "flag",
] as const;
export type AgentAccessory = (typeof AGENT_ACCESSORIES)[number];

/**
 * The worlds an agent can be (`AGENT_WORLDS` in `@cyryx-orbit/ui`'s agent engine, same list): the first six are the
 * preset colors' own, so a look without a world draws its color's.
 */
export const AGENT_WORLDS = [
  "ring",
  "bands",
  "moon",
  "ice",
  "giant",
  "twin",
  "ocean",
  "lava",
  "desert",
  "storm",
  "crystal",
  "double",
  "swirl",
  "spots",
  "clouds",
  "volcano",
  "canyon",
  "halo",
  "comet",
  "asteroid",
  "pearl",
  "nebula",
] as const;
export type AgentWorld = (typeof AGENT_WORLDS)[number];

export interface AgentAppearance {
  color?: AgentColor;
  eyes?: AgentEyes;
  accessory?: AgentAccessory;
  world?: AgentWorld;
  /**
   * Drawn only, never stored: the apps set it on the workspace's navigator, Kepler (the right hand), the one agent that
   * wears Kepler's painting (ADR 0280). `normalizeAppearance` never makes it, so it never reaches the server.
   */
  navigator?: boolean;
}

/** A look with every part an editor needs; the world may stay unset (it is then its color's). */
export type FullLook = Required<Omit<AgentAppearance, "world" | "navigator">> &
  Pick<AgentAppearance, "world" | "navigator">;

const pick = <T extends string>(list: readonly T[], v: unknown): T | undefined =>
  typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : undefined;

/** Only known values (the backend's allow-list); anything else falls back to the default look. */
export function normalizeAppearance(raw: unknown): AgentAppearance {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    color:
      pick(AGENT_COLORS, o.color) ??
      (typeof o.color === "string" && HEX_COLOR.test(o.color) ? (o.color.toLowerCase() as AgentColor) : undefined),
    eyes: pick(AGENT_EYES, o.eyes),
    accessory: pick(AGENT_ACCESSORIES, o.accessory),
    world: pick(AGENT_WORLDS, o.world),
  };
}
