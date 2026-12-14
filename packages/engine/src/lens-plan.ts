import { LENS_PLAN_PROTOCOL, LENS_ROUTE_TIMEOUT_MS, ROUTE_LIMITS } from "@cyryx-orbit/adapters";
import { and, type Database, eq, isNull, schema } from "@cyryx-orbit/db";
import type { Agent } from "./agents";
import { movableKindSql } from "./ai-accounts/chain";
import { recordPlanUsage, toolOff } from "./brains/claude-code";
import { BudgetExceededError, ConflictError, ValidationError } from "./errors";
import type { MachineCaller } from "./machine-hub";
import { assertPersonUnderLimit } from "./person-usage";
import { assertCanWork } from "./standing";
import { agentBudgetState, effectiveAgentBudget } from "./usage";
import { PLAN_FULL, planReading } from "./usage-pause";

export type LensHub = Pick<MachineCaller, "status" | "call">;
type SignIn = { kind: "codex" | "claude_code"; machineId: string; accountId: string };

const { machineAccounts: accounts, machines } = schema;

// A selection can contain private pixels. Only the signed-in person's own named
// plan on the agent's computer is eligible, never a borrowed login or an ambient key.
export async function lensPlans(db: Database, orgId: string, userId: string, hub?: LensHub) {
  const ready = new Map<string, SignIn>();
  if (!hub) return ready;
  const rows = await db
    .select({
      id: accounts.id,
      kind: accounts.kind,
      machineId: accounts.machineId,
      usage: accounts.usage,
    })
    .from(accounts)
    .innerJoin(
      machines,
      and(eq(machines.orgId, accounts.orgId), eq(machines.id, accounts.machineId), isNull(machines.deletedAt)),
    )
    .where(
      and(
        eq(accounts.orgId, orgId),
        eq(accounts.createdBy, userId),
        eq(accounts.status, "active"),
        eq(accounts.statusUnknown, false),
        movableKindSql,
      ),
    );
  const statuses = new Map(
    await Promise.all(
      [...new Set(rows.map((r) => r.machineId))].map(
        async (id) => [id, await hub.status(id).catch(() => null)] as const,
      ),
    ),
  );
  for (const { id, kind, machineId, usage } of rows) {
    if (kind !== "codex" && kind !== "claude_code") continue;
    const status = statuses.get(machineId);
    if (
      !status?.online ||
      status.orgId !== orgId ||
      status.paused ||
      status.moving ||
      status.protocol < LENS_PLAN_PROTOCOL ||
      toolOff(status, kind === "codex" ? "codex" : "claude")
    )
      continue;
    if ((planReading(usage, kind === "codex" ? "gpt-luna" : "claude-haiku", false)?.used ?? 0) >= PLAN_FULL) continue;
    ready.set(id, { accountId: id, kind, machineId });
  }
  return ready;
}

const schemaOfAnswer = {
  type: "object",
  properties: { answer: { type: "string" } },
  required: ["answer"],
  additionalProperties: false,
};
const tokens = (n: number | undefined) =>
  typeof n === "number" && Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;

export async function reviewOnPlan(
  db: Database,
  hub: LensHub,
  agent: Agent,
  userId: string,
  login: SignIn,
  request: { system: string; prompt: string; images: string[] },
  signal?: AbortSignal,
) {
  if (request.prompt.length > ROUTE_LIMITS.prompt)
    throw new ValidationError("Shorten the selections or start a new Lens conversation.", "lens.too_long");
  const { orgId, id: agentId } = agent;
  const { kind, machineId, accountId } = login;
  await assertCanWork(db, orgId, agentId);
  await assertPersonUnderLimit(db, orgId, userId);
  const budget = await effectiveAgentBudget(db, agent);
  const { spentNanoUsd, reservedNanoUsd } = await agentBudgetState(db, orgId, agentId);
  if (spentNanoUsd + reservedNanoUsd >= budget)
    throw new BudgetExceededError(agentId, spentNanoUsd, budget, spentNanoUsd < budget);
  signal?.throwIfAborted();
  // One attempt, with tools disabled. Never reroute a failed plan review to a key.
  const result = await hub
    .call(
      machineId,
      {
        op: "brain.route",
        agent: { id: agentId, handle: agent.handle },
        kind,
        account: accountId,
        system: request.system,
        prompt: request.prompt,
        lens: { images: request.images },
        schema: schemaOfAnswer,
      },
      { timeoutMs: LENS_ROUTE_TIMEOUT_MS + 5_000, signal },
    )
    .catch(() => null);
  if (!result || "busy" in result)
    throw new ConflictError(
      "This plan is busy or unavailable. Try again when it is connected.",
      "lens.plan_unavailable",
    );
  const model = result.model?.slice(0, 100) || kind;
  await recordPlanUsage(db, {
    orgId,
    agentId,
    kind: "summary",
    personId: userId,
    provider: kind,
    machineId,
    accountId,
    model,
    inputTokens: tokens(result.usage?.input),
    outputTokens: tokens(result.usage?.output),
    cacheReadTokens: tokens(result.usage?.cacheRead),
    cacheWriteTokens: tokens(result.usage?.cacheWrite),
  });
  signal?.throwIfAborted();
  const answer = result.json?.answer;
  if (typeof answer !== "string" || !answer.trim())
    throw new ValidationError("The plan could not read this selection.");
  return { answer: answer.slice(0, 8000), model, costNanoUsd: 0 };
}
