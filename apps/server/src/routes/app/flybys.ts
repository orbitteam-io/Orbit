import {
  createGoal,
  deleteGoal,
  FLYBY_CADENCES,
  FLYBY_MODES,
  FLYBY_TELLS,
  GOAL_MAY_ITEM_MAX,
  GOAL_MAY_MAX,
  GOAL_MEASURE_MAX,
  GOAL_TITLE_MAX,
  getFlyby,
  listGoals,
  setFlyby,
  updateGoal,
} from "@cyryx-orbit/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { type AppDeps, body, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";

const tags = ["Agents"];

const AgentParams = OrgParams.extend({ agentId: z.uuid() });
const GoalParams = AgentParams.extend({ goalId: z.uuid() });

const Goal = z
  .object({
    id: z.string(),
    title: z.string(),
    measure: z.string(),
    may: z.array(z.string()),
    state: z.enum(["new", "on", "drift"]),
    reading: z.string(),
    readAt: z.string().nullable(),
  })
  .openapi("AgentGoal");

const Change = z.object({
  kind: z.enum(["channel", "task", "approval", "goal", "meeting", "quiet", "routine"]),
  label: z.string(),
  count: z.number(),
  at: z.string().optional(),
});

const Flyby = z
  .object({
    on: z.boolean(),
    mode: z.enum(FLYBY_MODES),
    cadence: z.enum(FLYBY_CADENCES),
    cap: z.number(),
    tell: z.enum(FLYBY_TELLS),
    nextAt: z.string().nullable(),
    thinkingToday: z.number(),
    timezone: z.string(),
    pausedReason: z.string().nullable(),
    passes: z.array(
      z.object({
        id: z.string(),
        at: z.string(),
        kind: z.enum(["quiet", "acted", "capped", "working", "failed", "skipped"]),
        summary: z.string(),
        changes: z.array(Change),
        told: z.boolean(),
        code: z.string().nullable(),
      }),
    ),
    canManage: z.boolean(),
  })
  .openapi("AgentFlyby");

const GoalInput = z.object({
  title: z.string().min(1).max(GOAL_TITLE_MAX),
  measure: z.string().max(GOAL_MEASURE_MAX).optional(),
  may: z.array(z.string().max(GOAL_MAY_ITEM_MAX)).max(GOAL_MAY_MAX).optional(),
});

/** An agent's goals and fly-bys (ADR 0276), on its page. */
export function flybyRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const flybyDeps = { db: deps.db, pubsub: deps.adapters.pubsub };

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/agents/{agentId}/flyby",
      tags,
      security,
      summary: "An agent's fly-bys: settings and today's passes",
      request: { params: AgentParams },
      responses: { 200: json(Flyby), ...errors },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      return c.json(await getFlyby(flybyDeps, c.get("user").id, orgId, agentId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/agents/{agentId}/flyby",
      tags,
      security,
      summary: "Turn an agent's fly-bys on or off, or change how they run",
      description: "Who changes them becomes their creator: their runs report in that person's DM with the agent.",
      request: {
        params: AgentParams,
        body: body(
          z.object({
            on: z.boolean().optional(),
            mode: z.enum(FLYBY_MODES).optional(),
            cadence: z.enum(FLYBY_CADENCES).optional(),
            cap: z.number().int().min(1).max(24).optional(),
            tell: z.enum(FLYBY_TELLS).optional(),
          }),
        ),
      },
      responses: { 200: json(Flyby), ...errors },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      return c.json(await setFlyby(flybyDeps, c.get("user").id, orgId, agentId, c.req.valid("json")), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/agents/{agentId}/goals",
      tags,
      security,
      summary: "An agent's goals",
      request: { params: AgentParams },
      responses: { 200: json(z.object({ goals: z.array(Goal) })), ...errors },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      return c.json({ goals: await listGoals(deps.db, c.get("user").id, orgId, agentId) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/agents/{agentId}/goals",
      tags,
      security,
      summary: "Add a goal to an agent",
      request: { params: AgentParams, body: body(GoalInput) },
      responses: { 201: json(Goal, "Created"), ...errors },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      return c.json(await createGoal(flybyDeps, c.get("user").id, orgId, agentId, c.req.valid("json")), 201);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/organizations/{orgId}/agents/{agentId}/goals/{goalId}",
      tags,
      security,
      summary: "Change an agent's goal",
      description: "A new title or measure clears its reading: the next fly-by reads it again.",
      request: { params: GoalParams, body: body(GoalInput.partial()) },
      responses: { 200: json(Goal), ...errors },
    }),
    async (c) => {
      const { orgId, agentId, goalId } = c.req.valid("param");
      return c.json(await updateGoal(flybyDeps, c.get("user").id, orgId, agentId, goalId, c.req.valid("json")), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/agents/{agentId}/goals/{goalId}",
      tags,
      security,
      summary: "Remove an agent's goal",
      request: { params: GoalParams },
      responses: { 204: { description: "Removed" }, ...errors },
    }),
    async (c) => {
      const { orgId, agentId, goalId } = c.req.valid("param");
      await deleteGoal(flybyDeps, c.get("user").id, orgId, agentId, goalId);
      return c.body(null, 204);
    },
  );

  return app;
}
