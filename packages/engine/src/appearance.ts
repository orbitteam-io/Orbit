import type { PubSub } from "@cyryx-orbit/adapters";
import { and, type Database, eq, isNull, schema } from "@cyryx-orbit/db";
import { AGENT_ORBIS, AGENT_PORTRAIT_MAX, AGENT_PORTRAIT_MIN, AGENT_WORLDS, ORBI_HUES } from "@cyryx-orbit/tokens/look";
import type { Agent } from "./agents";
import { ownsOrManagesAgent, REACH_COLUMNS } from "./audience";
import { recordAudit } from "./audit";
import { caches } from "./cache";
import { ForbiddenError, NotFoundError, ValidationError } from "./errors";
import { publishAgentsChanged } from "./events";
import { requirePermission } from "./organizations";

const { agents } = schema;

/** The looks the app knows how to draw; anything else is refused. */
export const AGENT_LOOK = {
  colors: ["sky", "indigo", "violet", "rose", "amber", "green", "teal", "graphite"],
  eyes: ["round", "dots", "wide", "happy", "sleepy"],
  // Accessories drawn by the agent engine (packages/ui/src/agent/engine.js). Glasses were
  // dropped (2026-10-15): stored ones still load, and the app shows them with no accessory.
  accessories: [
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
  ],
  // The world it is (oceans, lava, rings…); without one it draws its color's (`@cyryx-orbit/tokens/look`).
  worlds: AGENT_WORLDS,
  // The painted Orbi it wears (ADR 0280 addendum of 2026-12-08); Kepler's is never one.
  orbis: AGENT_ORBIS,
} as const;

/** A custom color picked in "Personalizar": "#rrggbb", stored lowercase in the same field as a preset name. */
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

export interface AgentAppearance {
  color: (typeof AGENT_LOOK.colors)[number] | `#${string}`;
  eyes: (typeof AGENT_LOOK.eyes)[number];
  accessory: (typeof AGENT_LOOK.accessories)[number];
  world?: (typeof AGENT_LOOK.worlds)[number];
  orbi?: (typeof AGENT_LOOK.orbis)[number];
  portrait?: number;
}

/** A look as it is sent, checked by `validateAppearance`. */
export interface AppearanceInput {
  color?: unknown;
  eyes?: unknown;
  accessory?: unknown;
  world?: unknown;
  orbi?: unknown;
  portrait?: unknown;
}

export function validateAppearance(input: AppearanceInput): AgentAppearance {
  const pick = <T extends string>(value: unknown, allowed: readonly T[], field: string, or = ""): T => {
    if (typeof value !== "string" || !allowed.includes(value as T)) {
      throw new ValidationError(`appearance.${field} must be one of: ${allowed.join(", ")}${or}`);
    }
    return value as T;
  };
  const portrait = input.portrait;
  if (
    portrait !== undefined &&
    portrait !== null &&
    (!Number.isInteger(portrait) ||
      (portrait as number) < AGENT_PORTRAIT_MIN ||
      (portrait as number) > AGENT_PORTRAIT_MAX)
  ) {
    throw new ValidationError(
      `appearance.portrait must be an integer from ${AGENT_PORTRAIT_MIN} to ${AGENT_PORTRAIT_MAX}`,
    );
  }
  return {
    color:
      typeof input.color === "string" && HEX_COLOR.test(input.color)
        ? (input.color.toLowerCase() as `#${string}`)
        : pick(input.color, AGENT_LOOK.colors, "color", " or #rrggbb"),
    eyes: pick(input.eyes, AGENT_LOOK.eyes, "eyes"),
    accessory: pick(input.accessory ?? "none", AGENT_LOOK.accessories, "accessory"),
    ...(input.world === undefined || input.world === null
      ? {}
      : { world: pick(input.world, AGENT_LOOK.worlds, "world") }),
    ...(input.orbi === undefined || input.orbi === null ? {} : { orbi: pick(input.orbi, AGENT_LOOK.orbis, "orbi") }),
    ...(portrait === undefined || portrait === null ? {} : { portrait: portrait as number }),
  };
}

/**
 * Changes an agent's look (`appearance` on PATCH/POST …/agents). Its owner or who manages it (`ownsOrManagesAgent`,
 * ADR 0085 addendum of 2026-11-17); `checked`: the caller already decided that (`editAgent`, `createAgent`). Audited.
 * `null` goes back to the default look.
 */
export async function setAgentAppearance(
  db: Database,
  actorId: string,
  orgId: string,
  agentId: string,
  appearance: AppearanceInput | null,
  options: { pubsub?: PubSub; checked?: boolean } = {},
): Promise<Agent> {
  const membership = options.checked ? null : await requirePermission(db, actorId, orgId, "read");
  const [agent] = await db
    .select({ archivedAt: agents.archivedAt, appearance: agents.appearance, ...REACH_COLUMNS })
    .from(agents)
    .where(and(eq(agents.id, agentId), eq(agents.orgId, orgId), isNull(agents.deletedAt)));
  if (!agent || agent.archivedAt) throw new NotFoundError("Agent not found");
  if (!options.checked && !ownsOrManagesAgent(agent, actorId, membership)) {
    throw new ForbiddenError("Only the agent's owner or an admin can change its look");
  }
  const look = appearance === null ? null : validateAppearance(appearance);
  const [updated] = await db
    .update(agents)
    .set({ appearance: look, updatedAt: new Date() })
    .where(and(eq(agents.id, agentId), eq(agents.orgId, orgId)))
    .returning();
  if (!updated) throw new NotFoundError("Agent not found");
  caches.agents.delete(`${orgId}:${agentId}`);
  await recordAudit(db, {
    orgId,
    actor: { type: "person", id: actorId },
    action: "agent.appearance_changed",
    target: { type: "agent", id: agentId },
    details: { from: agent.appearance, to: look },
  });
  await publishAgentsChanged(options.pubsub, orgId);
  return updated;
}

/** The colors a fresh look takes: never teal, the navigator's (ADR 0280), nor graphite. */
const FRESH_COLORS = AGENT_LOOK.colors.filter((c) => c !== "graphite" && c !== "teal");

const seedHash = (text: string) =>
  [...text].reduce((h, c) => Math.imul(h ^ (c.codePointAt(0) ?? 0), 16777619) >>> 0, 2166136261);

/**
 * What the workspace's live agents wear: their worlds (a look without one wears its color's, as the apps draw it)
 * and their color-and-world pairs.
 */
async function wornLooks(db: Database, orgId: string) {
  const rows = await db
    .select({ appearance: agents.appearance })
    .from(agents)
    .where(and(eq(agents.orgId, orgId), isNull(agents.deletedAt), isNull(agents.archivedAt)));
  const worlds = new Set<string>();
  const orbis = new Set<string>();
  const pairs = new Set<string>();
  const colors = new Set<string>();
  for (const { appearance } of rows) {
    const color = appearance?.color ?? "sky";
    const world = appearance?.world ?? COLOR_WORLD[color] ?? "ring";
    worlds.add(world);
    if (appearance?.orbi) orbis.add(appearance.orbi);
    colors.add(color);
    pairs.add(`${color}|${world}`);
  }
  return { worlds, pairs, colors, orbis };
}

/** Each preset color's hue, to find the painted Orbi nearest it (graphite is grey). */
const COLOR_HUE: Record<string, number> = {
  sky: 205,
  indigo: 232,
  violet: 272,
  rose: 340,
  amber: 38,
  green: 140,
  teal: 178,
  graphite: -1,
};

const hueOf = (color: string): number => {
  const named = COLOR_HUE[color];
  if (named !== undefined) return named;
  const n = Number.parseInt(color.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (max === 0 || d / max < 0.18) return -1;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return Math.round((h * 60 + 360) % 360);
};

/**
 * The painted Orbi a new agent wears (ADR 0280 addendum of 2026-12-08): one nobody in the workspace wears while any is
 * free, the nearest to its color, so the body and the color it is shown in agree; the seed breaks ties.
 */
function orbiFor(color: string, worn: Set<string>, seed: number): (typeof AGENT_ORBIS)[number] {
  const want = hueOf(color);
  const free = AGENT_ORBIS.filter((o) => !worn.has(o));
  const pool = free.length > 0 ? free : [...AGENT_ORBIS];
  const gap = (o: (typeof AGENT_ORBIS)[number]) => {
    const h = ORBI_HUES[o] ?? -1;
    if (want < 0 || h < 0) return want === h ? 0 : 200;
    const d = Math.abs(h - want);
    return Math.min(d, 360 - d);
  };
  const ranked = pool.map((o, i) => ({ o, g: gap(o) + (((seed >>> (i % 24)) ^ i) % 7) })).sort((a, b) => a.g - b.g);
  return ranked[0]?.o ?? pool[0] ?? AGENT_ORBIS[0];
}

/** The world a preset color draws without one of its own (`PLANET_KINDS` in the agent engine). */
const COLOR_WORLD: Record<string, string> = {
  sky: "ring",
  indigo: "bands",
  violet: "bands",
  rose: "twin",
  amber: "giant",
  green: "ice",
  teal: "ice",
  graphite: "moon",
};

/**
 * A look no agent of the workspace wears yet, so two agents never look alike: a world none of them is, in a color none
 * of them wears (the default color first), else a color-and-world pair nobody has; `given` keeps what was chosen (its
 * color, eyes, accessory) and only adds the world. Picked from `seed` (the agent's handle), so the same workspace and
 * name give the same look. Never teal, the navigator's (Kepler's), nor the grey graphite (ADR 0280 addendum of
 * 2026-12-08).
 */
export async function freshLook(
  db: Database,
  orgId: string,
  seed: string,
  given?: AgentAppearance | null,
): Promise<AgentAppearance> {
  const { worlds, pairs, colors: worn, orbis } = await wornLooks(db, orgId);
  const h = seedHash(seed);
  const rotate = <T>(list: readonly T[], by: number) => list.map((_, i) => list[(i + by) % list.length] as T);
  // The default color first, then a color nobody wears yet, so two new agents never share one while any is free.
  const others = FRESH_COLORS.filter((c) => c !== "sky");
  const order: AgentAppearance["color"][] = ["sky", ...rotate(others, h % others.length)];
  const free = order.filter((c) => !worn.has(c));
  const colors: AgentAppearance["color"][] = given ? [given.color] : [...free, ...order.filter((c) => worn.has(c))];
  const allWorlds = rotate(AGENT_LOOK.worlds, (h >>> 5) % AGENT_LOOK.worlds.length);
  const unworn = allWorlds.filter((w) => !worlds.has(w));
  let color = colors[0] ?? "sky";
  let world: (typeof AGENT_LOOK.worlds)[number] | undefined = unworn[0];
  if (!world)
    for (const w of allWorlds) {
      const c = colors.find((one) => !pairs.has(`${one}|${w}`));
      if (c) {
        color = c;
        world = w;
        break;
      }
    }
  return {
    color,
    orbi: given?.orbi ?? orbiFor(color, orbis, h),
    eyes: given?.eyes ?? "round",
    accessory: given?.accessory ?? "none",
    world: world ?? allWorlds[0] ?? "ring",
    ...(given?.portrait === undefined ? {} : { portrait: given.portrait }),
  };
}
