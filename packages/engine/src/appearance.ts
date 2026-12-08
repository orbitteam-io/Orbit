import type { PubSub } from "@cyryx-orbit/adapters";
import { and, type Database, eq, isNull, schema } from "@cyryx-orbit/db";
import { AGENT_WORLDS } from "@cyryx-orbit/tokens/look";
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
} as const;

/** A custom color picked in "Personalizar": "#rrggbb", stored lowercase in the same field as a preset name. */
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

export interface AgentAppearance {
  color: (typeof AGENT_LOOK.colors)[number] | `#${string}`;
  eyes: (typeof AGENT_LOOK.eyes)[number];
  accessory: (typeof AGENT_LOOK.accessories)[number];
  world?: (typeof AGENT_LOOK.worlds)[number];
}

/** A look as it is sent, checked by `validateAppearance`. */
export interface AppearanceInput {
  color?: unknown;
  eyes?: unknown;
  accessory?: unknown;
  world?: unknown;
}

export function validateAppearance(input: AppearanceInput): AgentAppearance {
  const pick = <T extends string>(value: unknown, allowed: readonly T[], field: string, or = ""): T => {
    if (typeof value !== "string" || !allowed.includes(value as T)) {
      throw new ValidationError(`appearance.${field} must be one of: ${allowed.join(", ")}${or}`);
    }
    return value as T;
  };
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
  const pairs = new Set<string>();
  const colors = new Set<string>();
  for (const { appearance } of rows) {
    const color = appearance?.color ?? "sky";
    const world = appearance?.world ?? COLOR_WORLD[color] ?? "ring";
    worlds.add(world);
    colors.add(color);
    pairs.add(`${color}|${world}`);
  }
  return { worlds, pairs, colors };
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
  const { worlds, pairs, colors: worn } = await wornLooks(db, orgId);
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
    eyes: given?.eyes ?? "round",
    accessory: given?.accessory ?? "none",
    world: world ?? allWorlds[0] ?? "ring",
  };
}
