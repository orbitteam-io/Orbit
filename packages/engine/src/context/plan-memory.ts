import { ROUTE_LIMITS } from "@cyryx-orbit/adapters";
import { and, asc, eq, isNull, schema } from "@cyryx-orbit/db";
import { cutTextEnd } from "../format";
import type { OrgCall } from "../gateway";
import { answerOnPlan, planSignInsOf } from "../router-plan";
import { type ContextDeps, resolveSummaryModel } from "./summaries";

const { agents, organizationMembers } = schema;

/**
 * Memory that learns on a plan (ADR 0120 addendum of 2026-12-09). Learning from runs, reflection, thread and period
 * summaries and promoted skills call the workspace's summary model through the Model Gateway. A workspace that thinks
 * only on Claude or ChatGPT plans has no key for it, so memory never learned there. Now, with no key, the same call goes
 * to a plan sign-in on a computer (`brain.route`, every tool off, no session kept): the agent's own first, then the
 * workspace owner's, then the ones the workspace's agents think with that serve the owner. It is recorded on that plan
 * as a summary. A sign-in already past `BACKGROUND_PAUSE` of its window is skipped (`keepForPeople`): memory never
 * takes the quarter kept for people. Busy sign-ins (an agent's turn is open there) answer later: the job is retried.
 */

/** No key for the summary model and no plan sign-in online: memory waits, nothing is learned now. */
export class NoMemoryModelError extends Error {
  readonly code = "memory.no_model";
  constructor() {
    super("No AI model can learn now: connect a plan or an API key.");
  }
}

/** Every plan sign-in that could answer was busy or past its line: the outbox tries again later. */
export class MemoryPlanBusyError extends Error {
  readonly retryable = true;
  readonly code = "memory.plan_busy";
  constructor() {
    super("Every plan that could learn is busy now.");
  }
}

/** A text answer asked of a plan, which only answers in a schema's shape. */
const TEXT_SCHEMA = {
  type: "object",
  properties: { text: { type: "string" } },
  required: ["text"],
  additionalProperties: false,
} as const;

/**
 * A memory call: an `OrgCall` whose model is the workspace's summary model, picked here. `forUserId`: a person's own
 * work (their Second Brain, ADR 0310), answered on their plan first. `interactive`: the person waits for it, so it may
 * use the quarter kept for people.
 */
export type MemoryCall = Omit<OrgCall, "model" | "kind"> & { forUserId?: string; interactive?: boolean };

/** Whether the workspace's summary model has a key (its own or the server's). */
async function keyedModel(deps: ContextDeps, orgId: string): Promise<string | null> {
  const model = await resolveSummaryModel(deps, orgId).catch(() => null);
  if (!model) return null;
  return (await deps.gateway.hasModelCredential({ orgId, model, credentialId: null }).catch(() => false))
    ? model
    : null;
}

/** Whom a plan answers for here: the agent's owner (else the workspace's), and the agents whose plans may answer. */
async function whoFor(deps: ContextDeps, orgId: string, agentId: string | null | undefined, forUserId?: string) {
  if (forUserId) {
    const team = await deps.db
      .select({ id: agents.id })
      .from(agents)
      .where(and(eq(agents.orgId, orgId), isNull(agents.archivedAt)));
    return { userId: forUserId, agentIds: team.map((a) => a.id) };
  }
  const [owner] = await deps.db
    .select({ userId: organizationMembers.userId })
    .from(organizationMembers)
    .where(and(eq(organizationMembers.orgId, orgId), eq(organizationMembers.role, "owner")))
    .orderBy(asc(organizationMembers.createdAt))
    .limit(1);
  if (agentId) {
    const [agent] = await deps.db
      .select({ ownerUserId: agents.ownerUserId })
      .from(agents)
      .where(and(eq(agents.orgId, orgId), eq(agents.id, agentId)));
    const userId = agent?.ownerUserId ?? owner?.userId;
    return userId ? { userId, agentIds: [agentId] } : null;
  }
  if (!owner) return null;
  const team = await deps.db
    .select({ id: agents.id })
    .from(agents)
    .where(and(eq(agents.orgId, orgId), isNull(agents.archivedAt)));
  return { userId: owner.userId, agentIds: team.map((a) => a.id) };
}

/**
 * Whether memory can learn here now: the summary model has a key, or a plan sign-in that could answer is online.
 * Reflection, summaries and learning are queued only then (`summaryModelReady`).
 */
export async function memoryModelReady(deps: ContextDeps, orgId: string, userId?: string): Promise<boolean> {
  if (await keyedModel(deps, orgId)) return true;
  if (!deps.plans) return false;
  const signIns = await planSignInsOf(deps.db, deps.plans, orgId, userId, { routing: false }).catch(() => []);
  return signIns.length > 0;
}

/**
 * One memory call: on the summary model's key when it has one (as before), else on a plan. Answers like the gateway:
 * `text` is the model's words, or the JSON of `outputSchema`'s shape. Throws `NoMemoryModelError` with neither, and
 * `MemoryPlanBusyError` (retryable) when every plan that could answer is busy.
 */
export async function memoryComplete(
  deps: ContextDeps,
  memoryCall: MemoryCall,
): Promise<{ text: string; via: "key" | "plan" }> {
  const { forUserId, interactive, ...call } = memoryCall;
  const model = await keyedModel(deps, call.orgId);
  if (model) {
    const result = await deps.gateway.complete({ ...call, kind: "summary", model });
    return { text: result.text, via: "key" };
  }
  if (!deps.plans) throw new NoMemoryModelError();
  const schemaOf = call.outputSchema ?? TEXT_SCHEMA;
  const system = typeof call.system === "string" ? call.system : call.system.map((b) => b.text).join("\n\n");
  // The plan reads a shorter input than the gateway: the newest part is kept, as each caller already cuts its start.
  const prompt = cutTextEnd(
    call.messages.map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content))).join("\n\n"),
    ROUTE_LIMITS.prompt,
  );
  if (system.length > ROUTE_LIMITS.system || JSON.stringify(schemaOf).length > ROUTE_LIMITS.schema)
    throw new NoMemoryModelError();
  const who = await whoFor(deps, call.orgId, call.agentId, forUserId);
  if (!who) throw new NoMemoryModelError();
  const answer = await answerOnPlan({ db: deps.db, hub: deps.plans }, call.orgId, who, {
    system,
    prompt,
    schema: schemaOf as Record<string, unknown>,
    keepForPeople: !interactive,
  });
  if (answer === "none") throw new NoMemoryModelError();
  if (answer === "busy") throw new MemoryPlanBusyError();
  return {
    text: call.outputSchema ? JSON.stringify(answer.json) : String(answer.json.text ?? "").trim(),
    via: "plan",
  };
}
