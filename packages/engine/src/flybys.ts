import type { PubSub } from "@cyryx-orbit/adapters";
import { and, type Database, desc, eq, isNull, schema, sql } from "@cyryx-orbit/db";
import { getAgent } from "./agents";
import { managesRoutinesOf, seesAgentDetails } from "./audience";
import { recordAudit } from "./audit";
import { nextCronTime } from "./cron";
import { ForbiddenError, NotFoundError, ValidationError } from "./errors";
import { publishRoutineRuns } from "./events";
import {
  dayStart,
  FLYBY_CADENCES,
  FLYBY_CAPPED,
  FLYBY_CRON,
  FLYBY_DEFAULT_CAP,
  FLYBY_MODES,
  FLYBY_QUIET,
  FLYBY_TELLS,
  type FlybyCadence,
  type FlybyChange,
  type FlybyMode,
  type FlybyTarget,
  type FlybyTell,
  flybyEventOf,
  flybyTargetOf,
  goalsOf,
  thinkingToday,
} from "./flyby-look";
import { getMembership, requireActiveMembership } from "./organizations";
import { isRightHand } from "./right-hand";
import { routineBriefOf } from "./routine-brief";
import type { ToolDefinition, ToolSource } from "./tools/types";

const { agentGoals, messages, organizationMembers, organizationSettings, routineRuns, routines } = schema;

/*
 * Goals and fly-bys (ADR 0276): what an agent keeps working toward on its own, and the schedule it passes by on to see
 * what changed and act on it. A fly-by is a routine of the agent's (`target.type = "flyby"`), so it runs, waits,
 * reports and is held exactly as any routine; its look before thinking is `flyby-look.ts`. Both are set on the agent's
 * page by who manages its routines (`managesRoutinesOf`), and read there by who sees its details.
 */

export interface FlybyDeps {
  db: Database;
  pubsub?: PubSub;
  now?: () => Date;
}

export const GOALS_MAX = 5;
export const GOAL_TITLE_MAX = 140;
export const GOAL_MEASURE_MAX = 280;
export const GOAL_MAY_MAX = 6;
export const GOAL_MAY_ITEM_MAX = 60;
export const GOAL_READING_MAX = 140;
const PASSES_SHOWN = 12;

export interface GoalView {
  id: string;
  title: string;
  measure: string;
  may: string[];
  state: "new" | "on" | "drift";
  reading: string;
  readAt: string | null;
}

export interface FlybyPassView {
  id: string;
  at: string;
  /** `quiet` (looked, no AI), `acted` (thought), `capped` (the day's cap), `working`, `failed`, `skipped` (didn't run). */
  kind: "quiet" | "acted" | "capped" | "working" | "failed" | "skipped";
  /** The agent's record of what it did (an `acted` pass); empty otherwise. */
  summary: string;
  /** What its look saw (a thinking pass). */
  changes: FlybyChange[];
  /** Whether it told its owner (handed off). */
  told: boolean;
  code: string | null;
}

export interface FlybyView {
  on: boolean;
  mode: FlybyMode;
  cadence: FlybyCadence;
  cap: number;
  tell: FlybyTell;
  nextAt: string | null;
  /** Its passes of today that thought. */
  thinkingToday: number;
  timezone: string;
  /** Why it paused itself (`routines.paused_reason`), when it did. */
  pausedReason: string | null;
  /** Today's passes, newest first. */
  passes: FlybyPassView[];
  canManage: boolean;
}

export interface FlybySettings {
  on?: boolean;
  mode?: FlybyMode;
  cadence?: FlybyCadence;
  cap?: number;
  tell?: FlybyTell;
}

export interface GoalInput {
  title: string;
  measure?: string;
  may?: string[];
}

const nowOf = (deps: FlybyDeps) => deps.now?.() ?? new Date();

const goalView = (g: typeof agentGoals.$inferSelect): GoalView => ({
  id: g.id,
  title: g.title,
  measure: g.measure,
  may: g.may,
  state: g.state === "on" || g.state === "drift" ? g.state : "new",
  reading: g.reading,
  readAt: g.readAt?.toISOString() ?? null,
});

/** The agent and what the person may do with its goals and fly-bys; not found for whoever may not see its details. */
async function rightsOn(db: Database, actorId: string, orgId: string, agentId: string) {
  const membership = await getMembership(db, actorId, orgId);
  if (!membership) throw new NotFoundError("Agent not found");
  const agent = await getAgent(db, orgId, agentId);
  if (!agent || agent.archivedAt || !seesAgentDetails(agent, actorId, membership)) {
    throw new NotFoundError("Agent not found");
  }
  // Kepler keeps its own lanes (ADR 0137): goals and fly-bys are for the crew.
  if (isRightHand(agent)) throw new NotFoundError("Agent not found");
  return { agent, manages: managesRoutinesOf(agent, actorId, membership) };
}

async function requireManager(db: Database, actorId: string, orgId: string, agentId: string) {
  const rights = await rightsOn(db, actorId, orgId, agentId);
  if (!rights.manages) throw new ForbiddenError("Only who manages this agent's routines can do this");
  return rights.agent;
}

/** The person's zone in the workspace, else the workspace's ("UTC" without either). */
async function zoneFor(db: Database, orgId: string, userId: string): Promise<string> {
  const [row] = await db
    .select({ mine: organizationMembers.timezone, org: organizationSettings.timezone })
    .from(organizationMembers)
    .leftJoin(organizationSettings, eq(organizationSettings.orgId, organizationMembers.orgId))
    .where(and(eq(organizationMembers.orgId, orgId), eq(organizationMembers.userId, userId)));
  return row?.mine ?? row?.org ?? "UTC";
}

/** The agent's fly-by routine (one per agent), deleted ones left out. */
async function flybyRoutine(db: Database, orgId: string, agentId: string) {
  const [row] = await db
    .select()
    .from(routines)
    .where(
      and(
        eq(routines.orgId, orgId),
        eq(routines.agentId, agentId),
        isNull(routines.deletedAt),
        sql`${routines.target}->>'type' = 'flyby'`,
      ),
    )
    .orderBy(desc(routines.createdAt))
    .limit(1);
  return row ?? null;
}

const passKind = (status: string, code: string | null): FlybyPassView["kind"] => {
  if (status === "skipped") return code === FLYBY_QUIET ? "quiet" : code === FLYBY_CAPPED ? "capped" : "skipped";
  if (status === "reported" || status === "silent") return "acted";
  if (status === "failed") return "failed";
  if (status === "queued" || status === "starting" || status === "started") return "working";
  return "skipped";
};

/** The agent's fly-bys as its page shows them. */
export async function getFlyby(deps: FlybyDeps, actorId: string, orgId: string, agentId: string): Promise<FlybyView> {
  const { db } = deps;
  const { manages } = await rightsOn(db, actorId, orgId, agentId);
  const now = nowOf(deps);
  const routine = await flybyRoutine(db, orgId, agentId);
  const target = routine ? flybyTargetOf(routine.target) : null;
  const zone = routine?.timezone ?? (await zoneFor(db, orgId, actorId));
  const passes = routine
    ? await db
        .select()
        .from(routineRuns)
        .where(
          and(
            eq(routineRuns.routineId, routine.id),
            sql`${routineRuns.at} >= ${dayStart(now, zone).toISOString()}::timestamptz`,
          ),
        )
        .orderBy(desc(routineRuns.at))
        .limit(PASSES_SHOWN)
    : [];
  return {
    on: Boolean(routine?.active),
    mode: target?.mode ?? "goals",
    cadence: target?.cadence ?? "thrice",
    cap: target?.cap ?? FLYBY_DEFAULT_CAP,
    tell: target?.tell ?? "needs",
    nextAt: routine?.active && routine.nextRunAt ? routine.nextRunAt.toISOString() : null,
    thinkingToday: routine ? await thinkingToday(db, routine.id, zone, now) : 0,
    timezone: zone,
    pausedReason: routine && !routine.active ? routine.pausedReason : null,
    passes: passes.map((p) => {
      const kind = passKind(p.status, p.code);
      return {
        id: p.id,
        at: p.at.toISOString(),
        kind,
        summary: kind === "acted" ? p.summary.trim().slice(0, 400) : "",
        changes: flybyEventOf(p.event)?.changes ?? [],
        told: p.status === "reported",
        code: p.code,
      };
    }),
    canManage: manages,
  };
}

/**
 * Turns the agent's fly-bys on or off or changes how they run. Whoever changes them becomes their creator: its runs
 * report in their DM with the agent, in their zone. Off keeps the routine and its history, paused.
 */
export async function setFlyby(
  deps: FlybyDeps,
  actorId: string,
  orgId: string,
  agentId: string,
  settings: FlybySettings,
): Promise<FlybyView> {
  const { db } = deps;
  const agent = await requireManager(db, actorId, orgId, agentId);
  await requireActiveMembership(db, actorId, orgId);
  if (settings.cadence !== undefined && !FLYBY_CADENCES.includes(settings.cadence)) {
    throw new ValidationError("Unknown cadence", "flyby.cadence");
  }
  if (settings.mode !== undefined && !FLYBY_MODES.includes(settings.mode)) {
    throw new ValidationError("Unknown mode", "flyby.mode");
  }
  if (settings.tell !== undefined && !FLYBY_TELLS.includes(settings.tell)) {
    throw new ValidationError("Unknown choice", "flyby.tell");
  }
  if (settings.cap !== undefined && (!Number.isInteger(settings.cap) || settings.cap < 1 || settings.cap > 24)) {
    throw new ValidationError("The cap is 1 to 24 a day", "flyby.cap");
  }
  const now = nowOf(deps);
  const existing = await flybyRoutine(db, orgId, agentId);
  const was = existing ? flybyTargetOf(existing.target) : null;
  const target: FlybyTarget = {
    type: "flyby",
    mode: settings.mode ?? was?.mode ?? "goals",
    cadence: settings.cadence ?? was?.cadence ?? "thrice",
    cap: settings.cap ?? was?.cap ?? FLYBY_DEFAULT_CAP,
    tell: settings.tell ?? was?.tell ?? "needs",
  };
  const on = settings.on ?? existing?.active ?? false;
  const zone = await zoneFor(db, orgId, actorId);
  const cron = FLYBY_CRON[target.cadence];
  const fields = {
    agentId,
    name: target.mode === "check_in" ? `${agent.name}'s check-ins` : `${agent.name}'s fly-bys`,
    prompt:
      target.mode === "check_in"
        ? "Check-in: read what changed in your recent conversations, routines and reachable apps. Do not change any external system. Tell your person only when something needs their attention."
        : "Fly-by: look at what changed since your last look and work toward your goals.",
    target: target as unknown as Record<string, unknown>,
    triggerType: "schedule",
    phrase: null,
    cron,
    rule: null,
    timezone: zone,
    description: target.cadence,
    event: null,
    access: target.mode === "check_in" ? "read" : "act",
    report: "when_new",
    ownActions: [] as string[],
    createdByUserId: actorId,
    active: on,
    pausedReason: null,
    nextRunAt: on ? nextCronTime(cron, zone, now) : null,
    updatedAt: now,
  };
  let routineId: string;
  if (existing) {
    await db.update(routines).set(fields).where(eq(routines.id, existing.id));
    routineId = existing.id;
  } else {
    const [made] = await db
      .insert(routines)
      .values({ orgId, ...fields })
      .returning({ id: routines.id });
    if (!made) throw new Error("fly-by routine insert returned nothing");
    routineId = made.id;
  }
  await recordAudit(db, {
    orgId,
    actor: { type: "person", id: actorId },
    action: "agent.flyby_changed",
    target: { type: "agent", id: agentId },
    details: { on, cadence: target.cadence, cap: target.cap, tell: target.tell },
  });
  await publishRoutineRuns(deps.pubsub, orgId, routineId);
  return getFlyby(deps, actorId, orgId, agentId);
}

/** The agent's goals, in their order. */
export async function listGoals(db: Database, actorId: string, orgId: string, agentId: string): Promise<GoalView[]> {
  await rightsOn(db, actorId, orgId, agentId);
  return (await goalsOf(db, orgId, [agentId])).map(goalView);
}

function cleanGoal(input: Partial<GoalInput>) {
  const out: { title?: string; measure?: string; may?: string[] } = {};
  if (input.title !== undefined) {
    const title = input.title.trim().replace(/\s+/g, " ");
    if (!title) throw new ValidationError("Say what the goal is", "goal.title_required");
    if (title.length > GOAL_TITLE_MAX) throw new ValidationError("The goal is too long", "goal.too_long");
    out.title = title;
  }
  if (input.measure !== undefined) {
    const measure = input.measure.trim();
    if (measure.length > GOAL_MEASURE_MAX) throw new ValidationError("Too long", "goal.too_long");
    out.measure = measure;
  }
  if (input.may !== undefined) {
    const may = [...new Set(input.may.map((m) => m.trim().replace(/\s+/g, " ")).filter(Boolean))];
    if (may.length > GOAL_MAY_MAX || may.some((m) => m.length > GOAL_MAY_ITEM_MAX)) {
      throw new ValidationError("Too many or too long", "goal.too_long");
    }
    out.may = may;
  }
  return out;
}

export async function createGoal(
  deps: FlybyDeps,
  actorId: string,
  orgId: string,
  agentId: string,
  input: GoalInput,
): Promise<GoalView> {
  const { db } = deps;
  await requireManager(db, actorId, orgId, agentId);
  const clean = cleanGoal({ measure: "", may: [], ...input });
  const existing = await goalsOf(db, orgId, [agentId]);
  if (existing.length >= GOALS_MAX) throw new ValidationError(`At most ${GOALS_MAX} goals`, "goal.too_many");
  const [row] = await db
    .insert(agentGoals)
    .values({
      orgId,
      agentId,
      title: clean.title as string,
      measure: clean.measure ?? "",
      may: clean.may ?? [],
      position: (existing.at(-1)?.position ?? -1) + 1,
      createdByUserId: actorId,
    })
    .returning();
  if (!row) throw new Error("goal insert returned nothing");
  await recordAudit(db, {
    orgId,
    actor: { type: "person", id: actorId },
    action: "agent.goal_added",
    target: { type: "agent", id: agentId },
    details: { goalId: row.id },
  });
  return goalView(row);
}

async function loadGoal(db: Database, orgId: string, agentId: string, goalId: string) {
  const [row] = await db
    .select()
    .from(agentGoals)
    .where(and(eq(agentGoals.orgId, orgId), eq(agentGoals.agentId, agentId), eq(agentGoals.id, goalId)));
  if (!row) throw new NotFoundError("Goal not found");
  return row;
}

/** Changes a goal; a new title or measure clears its reading (it is a different goal to read). */
export async function updateGoal(
  deps: FlybyDeps,
  actorId: string,
  orgId: string,
  agentId: string,
  goalId: string,
  input: Partial<GoalInput>,
): Promise<GoalView> {
  const { db } = deps;
  await requireManager(db, actorId, orgId, agentId);
  const current = await loadGoal(db, orgId, agentId, goalId);
  const clean = cleanGoal(input);
  const reread =
    (clean.title !== undefined && clean.title !== current.title) ||
    (clean.measure !== undefined && clean.measure !== current.measure);
  const [row] = await db
    .update(agentGoals)
    .set({
      ...clean,
      ...(reread ? { state: "new", reading: "", readAt: null } : {}),
      updatedAt: nowOf(deps),
    })
    .where(eq(agentGoals.id, current.id))
    .returning();
  if (!row) throw new NotFoundError("Goal not found");
  return goalView(row);
}

export async function deleteGoal(deps: FlybyDeps, actorId: string, orgId: string, agentId: string, goalId: string) {
  const { db } = deps;
  await requireManager(db, actorId, orgId, agentId);
  const current = await loadGoal(db, orgId, agentId, goalId);
  await db.delete(agentGoals).where(eq(agentGoals.id, current.id));
  await recordAudit(db, {
    orgId,
    actor: { type: "person", id: actorId },
    action: "agent.goal_removed",
    target: { type: "agent", id: agentId },
    details: { goalId: current.id },
  });
}

export const SET_GOAL_READING_TOOL = "set_goal_reading";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The brief of a background run's trigger, when it is a fly-by's. */
async function flybyRunOf(ctx: { db: Database; orgId: string; triggerMessageId: string; background?: boolean }) {
  if (!ctx.background) return null;
  const [m] = await ctx.db
    .select({ meta: messages.meta })
    .from(messages)
    .where(and(eq(messages.orgId, ctx.orgId), eq(messages.id, ctx.triggerMessageId)));
  const brief = routineBriefOf(m?.meta);
  return brief?.flyby && !brief.checkIn ? brief : null;
}

/**
 * `set_goal_reading`, listed only on a fly-by's run (ADR 0276): the agent records how one of its own goals stands. It
 * changes nothing but that goal's reading, which its page shows.
 */
export function createGoalToolSource(deps: { pubsub?: PubSub } = {}): ToolSource {
  const tool: ToolDefinition = {
    name: SET_GOAL_READING_TOOL,
    description:
      'Record how one of your goals stands after you checked it on this fly-by: its goal_id, on_course or drifting, and the reading in a few words in the people\'s language ("Oldest is 38 min", "2 questions without an article"). Once per goal you checked.',
    scope: "",
    inputSchema: {
      type: "object",
      properties: {
        goal_id: { type: "string" },
        state: { type: "string", enum: ["on_course", "drifting"] },
        reading: { type: "string", minLength: 1, maxLength: GOAL_READING_MAX },
      },
      required: ["goal_id", "state", "reading"],
      additionalProperties: false,
    },
    describe: (input) => ({ title: "Goal reading", detail: String(input.reading ?? "") }),
    async execute(input, ctx) {
      const brief = await flybyRunOf(ctx);
      if (!brief) return { content: "set_goal_reading belongs to a fly-by's run; there is none here.", isError: true };
      const reading = String(input.reading ?? "")
        .trim()
        .replace(/\s+/g, " ")
        .slice(0, GOAL_READING_MAX);
      const goalId = String(input.goal_id ?? "");
      if (!UUID.test(goalId)) return { content: "No goal of yours has that goal_id.", isError: true };
      const state = input.state === "drifting" ? "drift" : "on";
      const updated = await ctx.db
        .update(agentGoals)
        .set({ state, reading, readAt: new Date(), updatedAt: new Date() })
        .where(and(eq(agentGoals.orgId, ctx.orgId), eq(agentGoals.agentId, ctx.agentId), eq(agentGoals.id, goalId)))
        .returning({ id: agentGoals.id });
      if (updated.length === 0) return { content: "No goal of yours has that goal_id.", isError: true };
      await publishRoutineRuns(deps.pubsub, ctx.orgId, brief.routineId);
      return { content: "Recorded." };
    },
  };
  return {
    name: "goals",
    async tools(ctx) {
      return (await flybyRunOf(ctx)) ? [tool] : [];
    },
  };
}
