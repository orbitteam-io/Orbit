import { createHmac, timingSafeEqual } from "node:crypto";
import { and, type Database, eq, isNull, schema } from "@cyryx-orbit/db";
import {
  ConflictError,
  createAgent,
  createRoutine,
  deriveSecret,
  NEW_AGENT_DEFAULTS,
  NotFoundError,
  processSource,
  RETIRED_PROCESSES,
  recordAudit,
  requirePermission,
  saveSkill,
  setAgentSkills,
  sha256,
  ValidationError,
} from "@cyryx-orbit/engine";
import { z } from "@hono/zod-openapi";
import type { AppDeps } from "./context";

export const Process = z
  .object({
    version: z.literal(1),
    skill: z.string().trim().min(1).max(4000),
    example: z.string().trim().min(1).max(1000),
    routine: z.string().trim().min(1).max(1000),
  })
  .strict();

export type Snapshot = {
  ref: string;
  name: string;
  role: string;
  instructions: string;
  process?: z.infer<typeof Process>;
  expiresAt?: number;
};
const template = (
  id: string,
  name: string,
  role: string,
  instructions: string,
  skill: string,
  example: string,
  routine: string,
): Snapshot => ({
  ref: id,
  name,
  role,
  instructions,
  process: { version: 1, skill, example, routine },
});
const templates = [
  template(
    "proposal-v1",
    "Proposal review",
    "Proposal editor",
    "Prepare an internal proposal draft. Use only the supplied brief. Flag estimates, scope changes and missing approvals. Never send the draft.",
    "Extract the deliverable, units and due date. Check the arithmetic. Separate explicit assumptions from approved scope. End with one decision for the reviewer.",
    "A fictional studio requests 3 illustrations for USD 120 each by Friday. Revisions have no agreed price.",
    "Ask the owner for an updated brief. If supplied, prepare the proposal for review and flag unpriced work.",
  ),
  template(
    "campaign-v1",
    "Campaign handoff",
    "Campaign coordinator",
    "Convert the supplied release brief into a checklist for human review. Do not contact anybody or publish.",
    "List each asset with its owner, approval state and next step. Keep unapproved items out of the release draft. Ask about missing assignments.",
    "Sample launch on Monday. The cover is approved. The video awaits legal review and has no assigned owner.",
    "Prepare a status draft from the approved brief. Ask for missing owners. Stop if the brief is absent.",
  ),
  template(
    "dinner-v1",
    "Dinner brief",
    "Dining coordinator",
    "Produce a dining request for review. Never infer restaurant inventory or create, change or cancel a booking.",
    "Extract party size, local date, time, time zone, dietary needs and location. Ask for missing details. Label all times as requests until verified.",
    "Birthday dinner for 6 on 2031-04-18 at 19:00 in San Francisco, near the hotel. One wheelchair space is required.",
    "Prepare an internal checklist of questions for the organizer from this week's request. Stop if the request is absent.",
  ),
];
export const catalogue = () => templates.filter((t) => !RETIRED_PROCESSES.includes(t.ref));

export const Source = z.union([
  z.object({ template: z.string().min(1).max(64) }).strict(),
  z.object({ ref: z.uuid(), token: z.string().regex(/^[\w-]{43}$/) }).strict(),
]);
export const ReviewInput = z
  .object({
    source: Source,
    decision: z.discriminatedUnion("type", [
      z.object({ type: z.literal("preview") }).strict(),
      z
        .object({
          type: z.literal("install"),
          reviewed: z.literal(true),
          proof: z.string().regex(/^\d{13}\.[a-f0-9]{64}$/),
        })
        .strict(),
    ]),
  })
  .strict();
export const Receipt = z.object({
  state: z.enum(["ready", "created", "existing"]),
  proof: z.string().optional(),
  agentId: z.uuid().optional(),
});

/** Bind the exact public fields to the installer, destination and revision. No client-supplied bundle is trusted. */
export async function installReviewed(
  deps: AppDeps,
  tx: Database,
  userId: string,
  orgId: string,
  snapshot: Snapshot,
  decision: z.infer<typeof ReviewInput>["decision"],
  policyVersion = 0,
): Promise<z.infer<typeof Receipt>> {
  const { importItems, organizations } = schema;
  const { ref, name, role, instructions, process } = snapshot;
  await requirePermission(tx, userId, orgId, "create_agents");
  if (process) await requirePermission(tx, userId, orgId, "manage_agents");
  const digest = sha256(
    JSON.stringify([
      ref,
      name,
      role,
      instructions,
      process?.version,
      process?.skill,
      process?.example,
      process?.routine,
      snapshot.expiresAt,
    ]),
  );
  const sign = (until: number) =>
    createHmac("sha256", deriveSecret(deps.config.ORBIT_SECRET, "orbi-copy-review"))
      .update(JSON.stringify([orgId, userId, digest, until, ...(policyVersion ? [policyVersion] : [])]))
      .digest("hex");
  // Serialize every installer in this workspace, regardless of which administrator clicked.
  const [destination] = await tx
    .select({ id: organizations.id })
    .from(organizations)
    .where(and(eq(organizations.id, orgId), eq(organizations.standing, "active"), isNull(organizations.deletionDueAt)))
    .for("update");
  if (!destination) throw new NotFoundError("Destination unavailable");
  if (snapshot.expiresAt !== undefined && snapshot.expiresAt <= Date.now()) throw new NotFoundError("Copy unavailable");
  if (decision.type === "install") {
    const [time, mac] = decision.proof.split(".");
    const until = Number(time);
    if (!mac || until <= Date.now() || !timingSafeEqual(Buffer.from(mac), Buffer.from(sign(until))))
      throw new ValidationError("Review this version again", "copy.review_expired");
  }
  const [existing] = await tx
    .select()
    .from(importItems)
    .where(
      and(
        eq(importItems.orgId, orgId),
        eq(importItems.sourceApp, processSource),
        eq(importItems.sourceRef, ref),
        eq(importItems.kind, "agent"),
      ),
    )
    .limit(1);
  // A second admin learns only that the workspace installed the version. Never reveal another user's private agent.
  if (existing) {
    if (existing.hash !== digest) throw new ConflictError("The revision has changed. A new version is required.");
    return { state: "existing", ...(existing.createdByUserId === userId ? { agentId: existing.targetId } : {}) };
  }
  if (decision.type === "preview") {
    const until = Math.min(snapshot.expiresAt ?? Infinity, Date.now() + 10 * 60_000);
    return { state: "ready", proof: `${until}.${sign(until)}` };
  }
  const agent = await createAgent(
    tx,
    userId,
    orgId,
    {
      name,
      role,
      instructions,
      handle: `orbi-${crypto.randomUUID().slice(0, 8)}`,
      audienceMode: "owner",
      mediaReplies: false,
    },
    NEW_AGENT_DEFAULTS,
    { restrictedCopy: true },
  );
  const track = async (kind: "agent" | "skill" | "routine", targetId: string) => {
    await tx.insert(importItems).values({
      orgId,
      sourceApp: processSource,
      sourceRef: ref,
      kind,
      key: kind,
      targetId,
      hash: digest,
      createdByUserId: userId,
    });
  };
  await track("agent", agent.id);
  if (process) {
    const blobs = deps.extras?.artifacts?.blobs;
    if (!blobs) throw new ValidationError("Storage is unavailable");
    const saved = await saveSkill({ db: tx, blobs }, userId, orgId, {
      name: `review-${agent.id}`,
      description: `Reviewed workflow for ${name}`,
      body: `${process.skill}\n\n## Synthetic example\n${process.example}`,
      source: "manual",
      defaultForNewAgents: false,
      createOnly: true,
      metadata: {},
    });
    await track("skill", saved.id);
    await setAgentSkills(tx, userId, orgId, agent.id, [{ skillId: saved.id, enabled: true }]);
    const routine = await createRoutine({ db: tx, pubsub: deps.adapters.pubsub }, userId, orgId, {
      name: `Review · ${name}`,
      prompt: process.routine,
      agentId: agent.id,
      target: { type: "dm" },
      trigger: { type: "schedule", phrase: "0 10 * * 5", timezone: "UTC" },
      paused: true,
    });
    await track("routine", routine.id);
  }
  await recordAudit(tx, {
    orgId,
    actor: { type: "person", id: userId },
    action: "agent.process_installed",
    target: { type: "agent", id: agent.id },
    details: { revision: ref, hasProcess: !!process },
  });
  return { state: "created", agentId: agent.id };
}
