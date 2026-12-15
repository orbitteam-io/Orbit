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

/**
 * The painted Orbis an agent may wear (ADR 0280 addendum of 2026-12-08): six of the crew and the family's fifty, each
 * its own body (`ORBI_ART` in `@cyryx-orbit/ui`'s agent folder). Kepler's is the navigator's alone, so never listed.
 */
export const AGENT_ORBIS = [
  "argo",
  "vega",
  "lyra",
  "orion",
  "nova",
  "cosmo",
  "orb-01",
  "orb-02",
  "orb-03",
  "orb-04",
  "orb-05",
  "orb-06",
  "orb-07",
  "orb-08",
  "orb-09",
  "orb-10",
  "orb-11",
  "orb-12",
  "orb-13",
  "orb-14",
  "orb-15",
  "orb-16",
  "orb-17",
  "orb-18",
  "orb-19",
  "orb-20",
  "orb-21",
  "orb-22",
  "orb-23",
  "orb-24",
  "orb-25",
  "orb-26",
  "orb-27",
  "orb-28",
  "orb-29",
  "orb-30",
  "orb-31",
  "orb-32",
  "orb-33",
  "orb-34",
  "orb-35",
  "orb-36",
  "orb-37",
  "orb-38",
  "orb-39",
  "orb-40",
  "orb-41",
  "orb-42",
  "orb-43",
  "orb-44",
  "orb-45",
  "orb-46",
  "orb-47",
  "orb-48",
  "orb-49",
  "orb-50",
] as const;
export type AgentOrbi = (typeof AGENT_ORBIS)[number];

/** Each Orbi's body hue in degrees (-1 for a grey one), so a new agent wears the Orbi nearest its color. */
export const ORBI_HUES: Record<AgentOrbi, number> = {
  argo: 214,
  vega: 272,
  lyra: 184,
  orion: 226,
  nova: 349,
  cosmo: 218,
  "orb-01": 65,
  "orb-02": 360,
  "orb-03": 330,
  "orb-04": 151,
  "orb-05": 74,
  "orb-06": 31,
  "orb-07": 44,
  "orb-08": 312,
  "orb-09": 331,
  "orb-10": 229,
  "orb-11": 335,
  "orb-12": 220,
  "orb-13": 202,
  "orb-14": 7,
  "orb-15": 286,
  "orb-16": 69,
  "orb-17": 126,
  "orb-18": 53,
  "orb-19": 348,
  "orb-20": 146,
  "orb-21": 36,
  "orb-22": 350,
  "orb-23": 85,
  "orb-24": 14,
  "orb-25": 177,
  "orb-26": 228,
  "orb-27": 338,
  "orb-28": 42,
  "orb-29": 286,
  "orb-30": 35,
  "orb-31": 149,
  "orb-32": 76,
  "orb-33": 340,
  "orb-34": 165,
  "orb-35": 166,
  "orb-36": 316,
  "orb-37": 218,
  "orb-38": 209,
  "orb-39": 312,
  "orb-40": 19,
  "orb-41": 95,
  "orb-42": 1,
  "orb-43": 231,
  "orb-44": 334,
  "orb-45": 186,
  "orb-46": 205,
  "orb-47": 75,
  "orb-48": 20,
  "orb-49": 21,
  "orb-50": 55,
};

/**
 * An Orbi's own color as a look's color (`#rrggbb`): what picking it in the editor sets, so it shows as painted; any
 * other color picked after it tints its body (ADR 0280, addendum of 2026-12-08). A grey Orbi's is a soft grey.
 */
export function orbiOwnColor(o: AgentOrbi): `#${string}` {
  const h = ORBI_HUES[o] ?? -1;
  if (h < 0) return "#8e95a3";
  const [s, v] = [0.62, 0.74];
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255);
  };
  return `#${[f(5), f(3), f(1)].map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

export interface AgentAppearance {
  color?: AgentColor;
  eyes?: AgentEyes;
  accessory?: AgentAccessory;
  world?: AgentWorld;
  /** The painted Orbi it wears; without one its world (or color) picks among the crew's. */
  orbi?: AgentOrbi;
  /** Marketplace portrait asset, 1-based. Absent on legacy and non-marketplace agents. */
  portrait?: number;
  /**
   * Drawn only, never stored: the apps set it on the workspace's navigator, Kepler (the right hand), the one agent that
   * wears Kepler's painting (ADR 0280). `normalizeAppearance` never makes it, so it never reaches the server.
   */
  navigator?: boolean;
}

/** A look with every part an editor needs; the world may stay unset (it is then its color's). */
export type FullLook = Required<Omit<AgentAppearance, "world" | "navigator" | "orbi" | "portrait">> &
  Pick<AgentAppearance, "world" | "navigator" | "orbi" | "portrait">;

export const AGENT_PORTRAIT_MIN = 1;
export const AGENT_PORTRAIT_MAX = 793;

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
    orbi: pick(AGENT_ORBIS, o.orbi),
    portrait:
      Number.isInteger(o.portrait) &&
      (o.portrait as number) >= AGENT_PORTRAIT_MIN &&
      (o.portrait as number) <= AGENT_PORTRAIT_MAX
        ? (o.portrait as number)
        : undefined,
  };
}
